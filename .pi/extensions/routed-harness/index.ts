import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { HeuristicEngine } from "./engines/heuristic.js";
import { HostedEngine } from "./engines/hosted.js";
import type { DecisionEngine, ThinkingLevel } from "./engines/types.js";
import { enforcePolicy, loadPolicy } from "./policy.js";
import { CacheTracker, estimateSwitchEconomics } from "./economics.js";
import { SignalTracker } from "./signals.js";
import { TraceLogger } from "./telemetry.js";
import { runIsolatedSubtask } from "./subagent.js";

export default function routedHarness(pi: ExtensionAPI) {
  const policy = loadPolicy();

  const heuristicEngine = new HeuristicEngine({
    cheapModel: policy.configBBaselineModel,
    frontierModel: policy.configABaselineModel,
  });

  const hostedEngine = new HostedEngine({
    cheapModel: policy.configBBaselineModel,
    frontierModel: policy.configABaselineModel,
  });

  const engines: Record<string, DecisionEngine> = {
    heuristic: heuristicEngine,
    hosted: hostedEngine,
  };

  const requestedEngine = (process.env.ROUTED_ENGINE ?? "heuristic")
    .trim()
    .toLowerCase();

  if (process.env.ROUTED_ENGINE && !engines[requestedEngine]) {
    console.error(
      `[routed-harness] Unknown ROUTED_ENGINE="${process.env.ROUTED_ENGINE}", defaulting to "heuristic".`
    );
  }

  let activeEngine: DecisionEngine =
    engines[requestedEngine] ?? heuristicEngine;
  let routingEnabled = process.env.ROUTED_ENABLED !== "false";
  let isFirstTurn = true;

  const cache = new CacheTracker(policy.configBBaselineModel, policy);
  const signals = new SignalTracker(policy.providerCooldown.durationSeconds);
  const logger = new TraceLogger("traces");

  // Level 1: Intra-session turn routing before each LLM call
  pi.on("turn_start", async (_event, ctx) => {
    const cacheState = cache.getSummary();
    const features = signals.snapshot(cacheState);

    if (!routingEnabled) {
      const pinnedSpec = policy.models[policy.pinnedFallbackModel];
      if (pinnedSpec && cache.currentModel !== pinnedSpec.id) {
        const target = ctx.modelRegistry.find(
          pinnedSpec.provider,
          pinnedSpec.modelId
        );
        if (target) {
          await pi.setModel(target);
          cache.onModelSwitch(pinnedSpec.id);
        }
      }
      return;
    }

    const suggestion = await activeEngine.suggest(features);
    const decision = enforcePolicy(suggestion, policy, features);
    const economics = estimateSwitchEconomics(
      cacheState,
      decision,
      policy,
      isFirstTurn
    );
    isFirstTurn = false;

    logger.logDecision({
      level: "session",
      features,
      suggestion,
      decision,
      economics,
    });

    if (economics.shouldSwitch) {
      const targetModel = ctx.modelRegistry.find(
        decision.provider,
        decision.modelId
      );
      if (targetModel) {
        await pi.setModel(targetModel);
        cache.onModelSwitch(decision.model);
      } else {
        console.error(
          `[routed-harness] WARNING: Model "${decision.provider}/${decision.modelId}" not found in modelRegistry.`
        );
      }
    }

    if (typeof pi.setThinkingLevel === "function") {
      pi.setThinkingLevel(decision.effort as ThinkingLevel);
    }
  });

  // Read-only wire verification (never mutates payload to preserve prompt cache)
  pi.on("before_provider_request", (_event, ctx) => {
    const active = ctx.model
      ? `${ctx.model.provider}/${ctx.model.id}`
      : "unknown";
    if (process.env.ROUTED_DEBUG === "1") {
      console.error(`[routed-harness] outgoing_request_model=${active}`);
    }
  });

  // Observe tool execution outcomes and touched file paths
  pi.on("tool_result", (event) => {
    signals.observeToolResult(event);
  });

  // Record token usage, modeled cost, and provider cooldown state
  pi.on("turn_end", (event, ctx) => {
    const ev = event as {
      usage?: Record<string, number>;
      message?: {
        usage?: Record<string, number>;
        stopReason?: string;
        errorMessage?: string;
      };
    };
    const usage = ev.usage ?? ev.message?.usage;
    const provider = ctx.model?.provider ?? cache.currentModel.split("/")[0];

    signals.observeTurnEnd(provider, usage, {
      stopReason: ev.message?.stopReason,
      errorMessage: ev.message?.errorMessage,
    });

    const recorded = cache.recordUsage(usage);
    logger.attachActualUsage(usage, recorded.actualCostUsd);
  });

  // Treat Pi context compaction as a prompt-cache reset
  pi.on("session_compact", () => {
    cache.markCold("compaction");
  });

  // Finalize trace and emit end-of-task receipt
  pi.on("agent_end", (_event, ctx) => {
    logger.finalizeOutcome("completed");
    const summary = cache.getSummary();
    const receipt = logger.formatReceipt({
      ...summary,
      configAModel: policy.configABaselineModel,
      routingEnabled,
    });
    if (ctx.hasUI) {
      ctx.ui.notify(receipt, "info");
    } else {
      console.error("\n" + receipt);
    }
  });

  // Level 2: Isolated sub-task delegation tool with written spec
  pi.registerTool({
    name: "delegate_subtask",
    label: "Delegate Isolated Sub-Task",
    description:
      "Run a scoped sub-task in a fresh Pi context using a concise written spec instead of full conversation history.",
    parameters: {
      type: "object" as const,
      properties: {
        goal: {
          type: "string" as const,
          description: "Clear statement of what the sub-task must accomplish.",
        },
        files: {
          type: "array" as const,
          items: { type: "string" as const },
          description: "List of target file paths relevant to the sub-task.",
        },
        constraints: {
          type: "string" as const,
          description: "Optional constraints or verification steps.",
        },
      },
      required: ["goal", "files"],
    } as any,
    async execute(_toolCallId, params) {
      const p = params as {
        goal: string;
        files?: string[];
        constraints?: string;
      };
      const res = await runIsolatedSubtask(
        {
          goal: p.goal,
          files: Array.isArray(p.files) ? p.files : [],
          constraints: p.constraints,
        },
        {
          engine: activeEngine,
          policy,
          signals,
          logger,
          routingEnabled,
        }
      );

      return {
        content: [
          {
            type: "text" as const,
            text: `[Subtask routed to ${res.model} via ${res.ruleFired}]\n${res.output}`,
          },
        ],
        details: res,
      };
    },
  });

  // Operator controls: /route [off|on|engine <name>|receipt]
  pi.registerCommand("route", {
    description:
      "Inspect routing decisions, swap engine (heuristic|hosted), view receipt, or toggle routing off/on.",
    handler: async (args, ctx) => {
      const tokens = args.trim().split(/\s+/).filter(Boolean);
      const sub = (tokens[0] ?? "").toLowerCase();

      if (sub === "off") {
        routingEnabled = false;
        const pinned = policy.models[policy.pinnedFallbackModel];
        if (pinned) {
          const target = ctx.modelRegistry.find(
            pinned.provider,
            pinned.modelId
          );
          if (target) {
            await pi.setModel(target);
            cache.onModelSwitch(pinned.id);
          }
        }
        ctx.ui.notify(
          `Routing disabled. Pinned to ${policy.pinnedFallbackModel}.`,
          "warning"
        );
        return;
      }

      if (sub === "on") {
        routingEnabled = true;
        ctx.ui.notify(
          `Routing enabled (active engine: ${activeEngine.name}).`,
          "info"
        );
        return;
      }

      if (sub === "engine") {
        const nextName = (tokens[1] ?? "").toLowerCase();
        if (!engines[nextName]) {
          ctx.ui.notify(
            `Unknown engine "${nextName}". Available: ${Object.keys(
              engines
            ).join(", ")}`,
            "error"
          );
          return;
        }
        activeEngine = engines[nextName];
        ctx.ui.notify(
          `Switched decision engine to ${activeEngine.name}.`,
          "info"
        );
        return;
      }

      if (sub === "receipt") {
        const summary = cache.getSummary();
        ctx.ui.notify(
          logger.formatReceipt({
            ...summary,
            configAModel: policy.configABaselineModel,
            routingEnabled,
          }),
          "info"
        );
        return;
      }

      ctx.ui.notify(
        `[Engine: ${activeEngine.name} | Enabled: ${routingEnabled}]\n` +
          logger.explainRecent(5),
        "info"
      );
    },
  });
}
