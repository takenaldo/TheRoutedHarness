import type { ThinkingLevel } from "./engines/types.ts";
import type { PolicyConfig, PolicyDecision } from "./policy.js";

export interface CacheState {
  currentModel: string | null;
  currentEffort: ThinkingLevel;
  prefixTokens: number;
  lastCallTimestampMs: number | null;
  isCold: boolean;
  coldReason: string;
  totalSpentUsd: number;
  estimatedPinnedConfigAUsd: number;
  totalCachedReadTokens: number;
  totalUncachedInputTokens: number;
  totalCacheWriteTokens: number;
  totalOutputTokens: number;
  switchCount: number;
  modelCallCounts: Record<string, number>;
}

export interface SwitchEconomics {
  stayCostUsd: number;
  switchCostUsd: number;
  netImmediateDeltaUsd: number;
  projectedHorizonSavingsUsd: number;
  cacheWarm: boolean;
  secondsSinceLastCall: number;
  prefixTokens: number;
  shouldSwitch: boolean;
  rationale: string;
}

export interface TokenUsageReport {
  input?: number;
  output?: number;
  cacheRead?: number;
  cacheWrite?: number;
  cached_tokens?: number;
  prompt_tokens?: number;
  completion_tokens?: number;
}

export class CacheTracker {
  private readonly policy: PolicyConfig;
  currentModel: string | null = null;
  currentEffort: ThinkingLevel = "medium";
  private prefixTokens = 2500; // Initial system + tool schema estimate
  private lastCallTimestampMs: number | null = null;
  private isCold = true;
  private coldReason = "initial_turn";

  private totalSpentUsd = 0;
  private estimatedPinnedConfigAUsd = 0;
  private totalCachedReadTokens = 0;
  private totalUncachedInputTokens = 0;
  private totalCacheWriteTokens = 0;
  private totalOutputTokens = 0;
  private switchCount = 0;
  private modelCallCounts: Record<string, number> = {};

  constructor(policy: PolicyConfig) {
    this.policy = policy;
  }

  markCold(reason: string): void {
    this.isCold = true;
    this.coldReason = reason;
    if (reason === "compaction") {
      // Compaction shrinks context back toward summary + system prompt
      this.prefixTokens = Math.min(this.prefixTokens, 6000);
    }
  }

  onModelSwitch(nextModel: string): void {
    if (this.currentModel && this.currentModel !== nextModel) {
      this.switchCount += 1;
    }
    this.currentModel = nextModel;
    this.isCold = true;
    this.coldReason = "model_switch";
  }

  onEffortSwitch(nextEffort: ThinkingLevel): void {
    this.currentEffort = nextEffort;
    if (!this.policy.effortSwitchPreservesCache) {
      this.isCold = true;
      this.coldReason = "effort_switch";
    }
  }

  state(nowMs = Date.now()): CacheState {
    const secondsSinceLastCall =
      this.lastCallTimestampMs === null
        ? Infinity
        : (nowMs - this.lastCallTimestampMs) / 1000;

    let warm = !this.isCold && this.currentModel !== null;
    if (warm && this.currentModel) {
      const spec = this.policy.models[this.currentModel];
      const ttl = spec?.cacheTtlSeconds ?? 300;
      if (secondsSinceLastCall > ttl) {
        warm = false;
      }
    }

    return {
      currentModel: this.currentModel,
      currentEffort: this.currentEffort,
      prefixTokens: this.prefixTokens,
      lastCallTimestampMs: this.lastCallTimestampMs,
      isCold: !warm,
      coldReason: warm ? "warm" : this.coldReason,
      totalSpentUsd: this.totalSpentUsd,
      estimatedPinnedConfigAUsd: this.estimatedPinnedConfigAUsd,
      totalCachedReadTokens: this.totalCachedReadTokens,
      totalUncachedInputTokens: this.totalUncachedInputTokens,
      totalCacheWriteTokens: this.totalCacheWriteTokens,
      totalOutputTokens: this.totalOutputTokens,
      switchCount: this.switchCount,
      modelCallCounts: { ...this.modelCallCounts },
    };
  }

  recordUsage(
    usage?: TokenUsageReport,
    nowMs = Date.now()
  ): {
    actualCostUsd: number;
    cachedRead: number;
    uncachedInput: number;
    cacheWrite: number;
    output: number;
  } {
    const cachedRead = usage?.cacheRead ?? usage?.cached_tokens ?? 0;
    const cacheWrite = usage?.cacheWrite ?? 0;
    const rawInput = usage?.input ?? usage?.prompt_tokens ?? 0;
    const uncachedInput = Math.max(0, rawInput - cachedRead - cacheWrite);
    const output = usage?.output ?? usage?.completion_tokens ?? 0;

    const activeId = this.currentModel ?? this.policy.pinnedFallbackModel;
    const spec =
      this.policy.models[activeId] ??
      this.policy.models[this.policy.pinnedFallbackModel] ??
      Object.values(this.policy.models)[0];

    const actualCostUsd =
      (uncachedInput * spec.prices.input +
        cachedRead * spec.prices.cacheRead +
        cacheWrite * spec.prices.cacheWrite +
        output * spec.prices.output) /
      1_000_000;

    // Estimate what staying pinned to Config A would have cost for the same call volume
    const configASpec =
      this.policy.models[this.policy.configABaselineModel] ??
      this.policy.models[this.policy.pinnedFallbackModel] ??
      spec;
    const configAEquivalentCost =
      (uncachedInput * configASpec.prices.input +
        cachedRead * configASpec.prices.cacheRead +
        cacheWrite * configASpec.prices.cacheWrite +
        output * configASpec.prices.output) /
      1_000_000;

    this.totalSpentUsd += actualCostUsd;
    this.estimatedPinnedConfigAUsd += configAEquivalentCost;
    this.totalCachedReadTokens += cachedRead;
    this.totalUncachedInputTokens += uncachedInput;
    this.totalCacheWriteTokens += cacheWrite;
    this.totalOutputTokens += output;
    this.modelCallCounts[activeId] = (this.modelCallCounts[activeId] ?? 0) + 1;

    // Update prefix size for next turn's stay-vs-switch estimate
    const totalPrompt = cachedRead + cacheWrite + uncachedInput;
    if (totalPrompt > 0) {
      this.prefixTokens = totalPrompt + output;
    }

    this.lastCallTimestampMs = nowMs;
    const providerCachedPrefix = cachedRead > 0 || cacheWrite > 0;
    this.isCold = !providerCachedPrefix;
    this.coldReason = providerCachedPrefix
      ? "warm"
      : "below_provider_cache_threshold";

    return { actualCostUsd, cachedRead, uncachedInput, cacheWrite, output };
  }
}

/**
 * Estimates the next-call cost of staying on the current model vs. switching to the target model,
 * explicitly accounting for warm prompt-cache read discounts and cold cache-write premiums.
 */
export function estimateSwitchEconomics(
  state: CacheState,
  decision: PolicyDecision,
  policy: PolicyConfig
): SwitchEconomics {
  const secondsSinceLastCall =
    state.lastCallTimestampMs === null
      ? Infinity
      : (Date.now() - state.lastCallTimestampMs) / 1000;
  const cacheWarm = !state.isCold;

  // Initial call or same model: no cross-model cache penalty
  if (!state.currentModel || state.currentModel === decision.model) {
    const spec =
      policy.models[decision.model] ?? Object.values(policy.models)[0];
    const rate = cacheWarm ? spec.prices.cacheRead : spec.prices.cacheWrite;
    const cost = (state.prefixTokens * rate) / 1_000_000;
    return {
      stayCostUsd: cost,
      switchCostUsd: cost,
      netImmediateDeltaUsd: 0,
      projectedHorizonSavingsUsd: 0,
      cacheWarm,
      secondsSinceLastCall,
      prefixTokens: state.prefixTokens,
      shouldSwitch: state.currentModel !== decision.model,
      rationale: !state.currentModel
        ? `Initial model selection (${decision.model})`
        : `Already on ${decision.model}`,
    };
  }

  const currentSpec =
    policy.models[state.currentModel] ?? Object.values(policy.models)[0];
  const targetSpec =
    policy.models[decision.model] ?? Object.values(policy.models)[0];

  const stayRate = cacheWarm
    ? currentSpec.prices.cacheRead
    : currentSpec.prices.cacheWrite;
  const stayCostUsd = (state.prefixTokens * stayRate) / 1_000_000;

  // Switching to a different model cannot reuse the old provider's cache -> pays cacheWrite
  const switchCostUsd =
    (state.prefixTokens * targetSpec.prices.cacheWrite) / 1_000_000;
  const netImmediateDeltaUsd = switchCostUsd - stayCostUsd;

  // Amortized savings over the next N turns once the new model's cache warms up
  const perTurnSteadySavings =
    ((currentSpec.prices.cacheRead - targetSpec.prices.cacheRead) *
      state.prefixTokens) /
    1_000_000;
  const projectedHorizonSavingsUsd =
    perTurnSteadySavings * policy.amortizationHorizonTurns;

  // Hard policy guardrails (e.g., sensitive path floor or failure step-up) override cache economics
  if (decision.forcedByGuardrail) {
    return {
      stayCostUsd,
      switchCostUsd,
      netImmediateDeltaUsd,
      projectedHorizonSavingsUsd,
      cacheWarm,
      secondsSinceLastCall,
      prefixTokens: state.prefixTokens,
      shouldSwitch: true,
      rationale: `Policy guardrail (${decision.ruleFired}) overrides warm-cache penalty`,
    };
  }

  // Cold cache (turn 0, TTL expired, or post-compaction): switching is cheap
  if (!cacheWarm) {
    return {
      stayCostUsd,
      switchCostUsd,
      netImmediateDeltaUsd,
      projectedHorizonSavingsUsd,
      cacheWarm,
      secondsSinceLastCall,
      prefixTokens: state.prefixTokens,
      shouldSwitch: true,
      rationale: `Cache is cold (${state.coldReason}); zero warm-cache penalty to switch`,
    };
  }

  // Warm cache: only switch if projected steady-state savings pay back the cache-write premium
  const paysBack = projectedHorizonSavingsUsd > netImmediateDeltaUsd;
  return {
    stayCostUsd,
    switchCostUsd,
    netImmediateDeltaUsd,
    projectedHorizonSavingsUsd,
    cacheWarm,
    secondsSinceLastCall,
    prefixTokens: state.prefixTokens,
    shouldSwitch: paysBack,
    rationale: paysBack
      ? `Warm switch pays back ($${projectedHorizonSavingsUsd.toFixed(
          5
        )} projected savings > $${netImmediateDeltaUsd.toFixed(
          5
        )} write penalty)`
      : `Blocked switch on warm cache (${
          state.prefixTokens
        } tokens): write penalty $${netImmediateDeltaUsd.toFixed(
          5
        )} exceeds horizon savings $${projectedHorizonSavingsUsd.toFixed(5)}`,
  };
}
