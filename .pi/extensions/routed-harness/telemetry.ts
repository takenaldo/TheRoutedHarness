import * as fs from "node:fs";
import * as path from "node:path";
import type { CacheState, SwitchEconomics } from "./economics.js";
import type { EngineSuggestion, SessionFeatures } from "./engines/types.ts";
import type { PolicyDecision } from "./policy.js";

export interface DecisionTraceRecord {
  timestamp: string;
  runId: string;
  decisionIndex: number;
  level: "session" | "subtask";
  features: SessionFeatures;
  suggestion: EngineSuggestion;
  decision: PolicyDecision;
  economics: SwitchEconomics;
  actualUsage?: {
    actualCostUsd: number;
    cachedRead: number;
    uncachedInput: number;
    cacheWrite: number;
    output: number;
  };
  taskOutcome?: string;
}

export class TraceLogger {
  private readonly traceFilePath: string;
  private readonly runId: string;
  private readonly records: DecisionTraceRecord[] = [];

  constructor(traceDir = "traces/") {
    const resolvedDir = path.resolve(process.cwd(), traceDir);
    fs.mkdirSync(resolvedDir, { recursive: true });
    this.runId = `${new Date().toISOString().replace(/[:.]/g, "-")}-${
      process.pid
    }`;
    this.traceFilePath = path.join(
      resolvedDir,
      `decisions-${this.runId}.jsonl`
    );
  }

  recordDecision(entry: {
    features: SessionFeatures;
    suggestion: EngineSuggestion;
    decision: PolicyDecision;
    economics: SwitchEconomics;
    level?: "session" | "subtask";
  }): number {
    const idx = this.records.length;
    const record: DecisionTraceRecord = {
      timestamp: new Date().toISOString(),
      runId: this.runId,
      decisionIndex: idx,
      level: entry.level ?? "session",
      features: entry.features,
      suggestion: entry.suggestion,
      decision: entry.decision,
      economics: entry.economics,
    };
    this.records.push(record);
    this.flush();
    return idx;
  }

  attachActualUsage(
    usage?: {
      input?: number;
      output?: number;
      cacheRead?: number;
      cacheWrite?: number;
      cached_tokens?: number;
      prompt_tokens?: number;
      completion_tokens?: number;
    },
    actualCostUsd = 0,
    recordIndex?: number
  ): void {
    const targetIdx = recordIndex ?? this.records.length - 1;
    const target = this.records[targetIdx];
    if (!target || !usage) return;

    const cachedRead = usage.cacheRead ?? usage.cached_tokens ?? 0;
    const cacheWrite = usage.cacheWrite ?? 0;
    const rawInput = usage.input ?? usage.prompt_tokens ?? 0;
    const uncachedInput = Math.max(0, rawInput - cachedRead - cacheWrite);
    const output = usage.output ?? usage.completion_tokens ?? 0;

    target.actualUsage = {
      actualCostUsd,
      cachedRead,
      uncachedInput,
      cacheWrite,
      output,
    };
    this.flush();
  }

  recordSubtask(entry: {
    features: SessionFeatures;
    decision: PolicyDecision;
    actualCostUsd: number;
    cachedRead: number;
    uncachedInput: number;
    output: number;
    outcome: string;
  }): void {
    const idx = this.records.length;
    const record: DecisionTraceRecord = {
      timestamp: new Date().toISOString(),
      runId: this.runId,
      decisionIndex: idx,
      level: "subtask",
      features: entry.features,
      suggestion: {
        engine: "subtask-router",
        model: entry.decision.model,
        tier: entry.decision.tier,
        effort: entry.decision.effort,
        confidence: 0.85,
        reason: entry.decision.reason,
      },
      decision: entry.decision,
      economics: {
        stayCostUsd: 0,
        switchCostUsd: entry.actualCostUsd,
        netImmediateDeltaUsd: entry.actualCostUsd,
        projectedHorizonSavingsUsd: 0,
        cacheWarm: false,
        secondsSinceLastCall: Infinity,
        prefixTokens: entry.features.prefixTokens,
        shouldSwitch: true,
        rationale: "Fresh sub-task context starts cold",
      },
      actualUsage: {
        actualCostUsd: entry.actualCostUsd,
        cachedRead: entry.cachedRead,
        uncachedInput: entry.uncachedInput,
        cacheWrite: 0,
        output: entry.output,
      },
      taskOutcome: entry.outcome,
    };
    this.records.push(record);
    this.flush();
  }

  finalizeTask(outcome: string): void {
    for (const r of this.records) {
      if (!r.taskOutcome) {
        r.taskOutcome = outcome;
      }
    }
    this.flush();
  }

  explainRecent(limit = 5): string {
    if (this.records.length === 0) {
      return "No routing decisions recorded yet in this session.";
    }
    const slice = this.records.slice(-limit);
    const lines = slice.map((r) => {
      const action = r.economics.shouldSwitch
        ? `SELECTED ${r.decision.model} (effort=${r.decision.effort})`
        : `KEPT current model (blocked switch to ${r.decision.model})`;
      return (
        `#${r.decisionIndex} [${r.level}] ${action}\n` +
        `  Rule: ${r.decision.ruleFired} | Engine(${r.suggestion.engine}): ${r.suggestion.reason}\n` +
        `  Economics: stay=$${r.economics.stayCostUsd.toFixed(
          5
        )} vs switch=$${r.economics.switchCostUsd.toFixed(5)} (${
          r.economics.rationale
        })`
      );
    });
    return lines.join("\n\n");
  }

  formatReceipt(cacheState: CacheState, configAModelId: string): string {
    const totalInput =
      cacheState.totalCachedReadTokens +
      cacheState.totalUncachedInputTokens +
      cacheState.totalCacheWriteTokens;
    const cacheHitRate =
      totalInput > 0
        ? ((cacheState.totalCachedReadTokens / totalInput) * 100).toFixed(1)
        : "0.0";

    const mix = Object.entries(cacheState.modelCallCounts)
      .map(([model, calls]) => `${model}: ${calls} calls`)
      .join(", ");

    const estimatedDelta =
      cacheState.estimatedPinnedConfigAUsd - cacheState.totalSpentUsd;

    return [
      "=== ROUTED HARNESS TASK RECEIPT ===",
      `Model Mix:          ${mix || "none"}`,
      `Model Switches:     ${cacheState.switchCount}`,
      `Cache Hit Rate:     ${cacheHitRate}% (${cacheState.totalCachedReadTokens} cached / ${totalInput} total input tokens)`,
      `Actual Total Cost:  $${cacheState.totalSpentUsd.toFixed(4)}`,
      `Pinned Config A (${configAModelId}) [ESTIMATE]: $${cacheState.estimatedPinnedConfigAUsd.toFixed(
        4
      )} (est. savings: $${estimatedDelta.toFixed(4)})`,
      `Trace File:         ${this.traceFilePath}`,
    ].join("\n");
  }

  private flush(): void {
    const content =
      this.records.map((r) => JSON.stringify(r)).join("\n") + "\n";
    fs.writeFileSync(this.traceFilePath, content, "utf-8");
  }
}
