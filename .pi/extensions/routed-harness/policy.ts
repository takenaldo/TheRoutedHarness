import * as fs from "node:fs";
import * as path from "node:path";
import type {
  EngineSuggestion,
  ModelSpec,
  ModelTier,
  SessionFeatures,
  ThinkingLevel,
} from "./engines/types.js";

export interface PathFloorRule {
  pattern: string;
  minTier: ModelTier;
  minEffort: ThinkingLevel;
}

export interface PolicyConfig {
  version: string;
  pinnedFallbackModel: string;
  configABaselineModel: string;
  configBBaselineModel: string;
  costCeilingUsdPerTask: number;
  latencyTargetMs: number;
  amortizationHorizonTurns: number;
  effortSwitchPreservesCache: boolean;
  providerCooldown: {
    durationSeconds: number;
  };
  models: Record<string, ModelSpec>;
  pathFloors: PathFloorRule[];
  stepUp: {
    afterConsecutiveFailures: number;
    afterRepeatedEdits: number;
    afterTurnsWithoutProgress: number;
  };
  stepDown: {
    afterCleanTurns: number;
  };
}

export interface PolicyDecision {
  model: string;
  provider: string;
  modelId: string;
  tier: ModelTier;
  effort: ThinkingLevel;
  ruleFired: string;
  forcedByGuardrail: boolean;
  reason: string;
}

const EFFORT_RANK: Record<ThinkingLevel, number> = {
  off: 0,
  minimal: 1,
  low: 2,
  medium: 3,
  high: 4,
  xhigh: 5,
};

function maxEffort(a: ThinkingLevel, b: ThinkingLevel): ThinkingLevel {
  return EFFORT_RANK[a] >= EFFORT_RANK[b] ? a : b;
}

function minEffort(a: ThinkingLevel, b: ThinkingLevel): ThinkingLevel {
  return EFFORT_RANK[a] <= EFFORT_RANK[b] ? a : b;
}

export function defaultPolicy(): PolicyConfig {
  return {
    version: "1.1.0",
    pinnedFallbackModel: "google/gemini-4-hydrogen",
    configABaselineModel: "google/gemini-4-hydrogen",
    configBBaselineModel: "groq/openai/gpt-oss-120b",
    costCeilingUsdPerTask: 1.5,
    latencyTargetMs: 8000,
    amortizationHorizonTurns: 4,
    effortSwitchPreservesCache: false,
    providerCooldown: {
      durationSeconds: 60,
    },
    models: {
      "groq/openai/gpt-oss-120b": {
        id: "groq/openai/gpt-oss-120b",
        provider: "groq",
        modelId: "openai/gpt-oss-120b",
        tier: "cheap",
        cacheTtlSeconds: 300,
        prices: {
          input: 0.33,
          cacheRead: 0.17,
          cacheWrite: 0.33,
          output: 0.71,
        },
      },
      "google/gemini-4-hydrogen": {
        id: "google/gemini-4-hydrogen",
        provider: "google",
        modelId: "gemini-4-hydrogen",
        tier: "frontier",
        cacheTtlSeconds: 3600,
        prices: {
          input: 1.5,
          cacheRead: 0.075,
          cacheWrite: 1.5,
          output: 7.5,
        },
      },
    },
    pathFloors: [
      {
        pattern: "^(payments|auth|security|billing)(/|$)",
        minTier: "frontier",
        minEffort: "medium",
      },
    ],
    stepUp: {
      afterConsecutiveFailures: 2,
      afterRepeatedEdits: 2,
      afterTurnsWithoutProgress: 3,
    },
    stepDown: {
      afterCleanTurns: 2,
    },
  };
}

export function loadPolicy(policyPath = "policy.yaml"): PolicyConfig {
  const base = defaultPolicy();
  const resolved = path.resolve(process.cwd(), policyPath);

  if (fs.existsSync(resolved)) {
    const raw = fs.readFileSync(resolved, "utf-8").trim();
    if (raw.startsWith("{")) {
      const parsed = JSON.parse(raw) as Partial<PolicyConfig>;
      Object.assign(base, parsed, {
        models: { ...base.models, ...(parsed.models ?? {}) },
        providerCooldown: {
          ...base.providerCooldown,
          ...(parsed.providerCooldown ?? {}),
        },
      });
    } else if (raw) {
      for (const line of raw.split("\n")) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith("#")) continue;
        const match = trimmed.match(/^([a-zA-Z0-9_]+):\s*(.+)$/);
        if (!match) continue;
        const [, key, valRaw] = match;
        const val = valRaw.replace(/^["']|["']$/g, "").trim();
        if (key === "version") base.version = val;
        if (key === "pinned_fallback_model") base.pinnedFallbackModel = val;
        if (key === "config_a_baseline_model") base.configABaselineModel = val;
        if (key === "config_b_baseline_model") base.configBBaselineModel = val;
        if (key === "cost_ceiling_usd_per_task")
          base.costCeilingUsdPerTask = Number(val);
        if (key === "latency_target_ms") base.latencyTargetMs = Number(val);
        if (key === "amortization_horizon_turns")
          base.amortizationHorizonTurns = Number(val);
        if (key === "effort_switch_preserves_cache")
          base.effortSwitchPreservesCache = val === "true";
        if (key === "provider_cooldown_seconds")
          base.providerCooldown.durationSeconds = Number(val);
      }
    }
  }

  if (process.env.ROUTED_PINNED_MODEL?.trim()) {
    base.pinnedFallbackModel = process.env.ROUTED_PINNED_MODEL.trim();
  }

  return base;
}

function findModelByTier(policy: PolicyConfig, tier: ModelTier): ModelSpec {
  const specs = Object.values(policy.models);
  return (
    specs.find((m) => m.tier === tier) ??
    policy.models[policy.pinnedFallbackModel] ??
    specs[0]
  );
}

function findAvailableModel(
  policy: PolicyConfig,
  cooledDown: Set<string>
): ModelSpec | null {
  const specs = Object.values(policy.models);
  return (
    specs.find((m) => !cooledDown.has(m.provider) && m.tier === "frontier") ??
    specs.find((m) => !cooledDown.has(m.provider)) ??
    null
  );
}

export function enforcePolicy(
  suggestion: EngineSuggestion,
  policy: PolicyConfig,
  features: SessionFeatures
): PolicyDecision {
  const cheapSpec = findModelByTier(policy, "cheap");
  const frontierSpec = findModelByTier(policy, "frontier");
  const cooledDown = new Set(features.cooledDownProviders ?? []);

  let chosenSpec =
    policy.models[suggestion.model] ?? findModelByTier(policy, suggestion.tier);
  let effort: ThinkingLevel = suggestion.effort;
  let ruleFired = "engine_suggestion_accepted";
  let forcedByGuardrail = false;
  let reason = suggestion.reason;

  if (
    policy.latencyTargetMs < 5000 &&
    EFFORT_RANK[effort] > EFFORT_RANK.medium
  ) {
    effort = minEffort(effort, "medium");
    ruleFired = "latency_target_effort_cap";
    reason = `Capped effort to ${effort} to meet ${policy.latencyTargetMs}ms latency target`;
  }

  if (features.spentUsdSoFar >= policy.costCeilingUsdPerTask) {
    chosenSpec = cheapSpec;
    effort = "low";
    ruleFired = "cost_ceiling_downgrade";
    forcedByGuardrail = true;
    reason = `Task spend ($${features.spentUsdSoFar.toFixed(
      4
    )}) reached ceiling ($${policy.costCeilingUsdPerTask.toFixed(2)})`;
    return {
      model: chosenSpec.id,
      provider: chosenSpec.provider,
      modelId: chosenSpec.modelId,
      tier: chosenSpec.tier,
      effort,
      ruleFired,
      forcedByGuardrail,
      reason,
    };
  }

  for (const floor of policy.pathFloors) {
    const regex = new RegExp(floor.pattern);
    const matchedFile = features.touchedPaths.find((p) => regex.test(p));
    if (matchedFile) {
      if (floor.minTier === "frontier" && chosenSpec.tier !== "frontier") {
        chosenSpec = frontierSpec;
      }
      effort = maxEffort(effort, floor.minEffort);
      ruleFired = "sensitive_path_floor";
      forcedByGuardrail = true;
      reason = `Sensitive path (${matchedFile}) requires >= ${floor.minTier} at ${floor.minEffort} effort`;
      return {
        model: chosenSpec.id,
        provider: chosenSpec.provider,
        modelId: chosenSpec.modelId,
        tier: chosenSpec.tier,
        effort,
        ruleFired,
        forcedByGuardrail,
        reason,
      };
    }
  }

  const shouldStepUp =
    features.consecutiveFailures >= policy.stepUp.afterConsecutiveFailures ||
    features.repeatedEditCount >= policy.stepUp.afterRepeatedEdits ||
    features.turnsWithoutProgress >= policy.stepUp.afterTurnsWithoutProgress;

  if (shouldStepUp && chosenSpec.tier !== "frontier") {
    chosenSpec = frontierSpec;
    effort = maxEffort(effort, "high");
    ruleFired = "runtime_signal_step_up";
    forcedByGuardrail = true;
    reason = `Policy stepped up to ${chosenSpec.id} due to runtime failure/stall signals`;
  } else if (
    !shouldStepUp &&
    features.cleanStreak >= policy.stepDown.afterCleanTurns &&
    chosenSpec.tier === "frontier"
  ) {
    if (cooledDown.has(cheapSpec.provider)) {
      ruleFired = "provider_cooldown_hold";
      forcedByGuardrail = true;
      reason = `Held ${chosenSpec.id} because ${cheapSpec.provider} is in 60s rate-limit cooldown`;
    } else {
      chosenSpec = cheapSpec;
      effort = "low";
      ruleFired = "clean_streak_step_down";
      reason = `Stepped down to ${chosenSpec.id} after ${features.cleanStreak} clean turns`;
    }
  }

  if (cooledDown.has(chosenSpec.provider)) {
    const failoverSpec = findAvailableModel(policy, cooledDown);
    if (failoverSpec && failoverSpec.id !== chosenSpec.id) {
      const throttledProvider = chosenSpec.provider;
      chosenSpec = failoverSpec;
      ruleFired = "provider_cooldown_failover";
      forcedByGuardrail = true;
      reason = `Failed over to ${chosenSpec.id} because ${throttledProvider} is in 60s rate-limit cooldown`;
    }
  }

  return {
    model: chosenSpec.id,
    provider: chosenSpec.provider,
    modelId: chosenSpec.modelId,
    tier: chosenSpec.tier,
    effort,
    ruleFired,
    forcedByGuardrail,
    reason,
  };
}
