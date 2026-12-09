export type ThinkingLevel =
  | "off"
  | "minimal"
  | "low"
  | "medium"
  | "high"
  | "xhigh";
export type ModelTier = "cheap" | "frontier";

export interface ModelPrices {
  input: number; // USD per 1M uncached input tokens
  cacheRead: number; // USD per 1M cached input tokens
  cacheWrite: number; // USD per 1M cache-write tokens
  output: number; // USD per 1M output tokens
}

export interface ModelSpec {
  id: string; // e.g. "google/gemini-3.5-flash"
  provider: string; // e.g. "google"
  modelId: string; // e.g. "gemini-3.5-flash"
  tier: ModelTier;
  cacheTtlSeconds: number;
  prices: ModelPrices;
}

export interface SessionFeatures {
  turnIndex: number;
  prefixTokens: number;
  cacheWarm: boolean;
  secondsSinceLastCall: number;
  consecutiveFailures: number;
  repeatedEditCount: number;
  turnsWithoutProgress: number;
  cleanStreak: number;
  touchedPaths: string[];
  isSubtask: boolean;
  subtaskFileCount: number;
  spentUsdSoFar: number;
}

export interface EngineSuggestion {
  engine: string;
  model: string;
  tier: ModelTier;
  effort: ThinkingLevel;
  confidence: number;
  reason: string;
}

export interface DecisionEngine {
  readonly name: string;
  suggest(features: SessionFeatures): Promise<EngineSuggestion>;
}

export interface SessionFeatures {
  turnIndex: number;
  prefixTokens: number;
  cacheWarm: boolean;
  secondsSinceLastCall: number;
  consecutiveFailures: number;
  repeatedEditCount: number;
  turnsWithoutProgress: number;
  cleanStreak: number;
  touchedPaths: string[];
  isSubtask: boolean;
  subtaskFileCount: number;
  spentUsdSoFar: number;
  cooledDownProviders?: string[];
}
