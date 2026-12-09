import type {
  DecisionEngine,
  EngineSuggestion,
  SessionFeatures,
} from "./types.js";

export interface HeuristicOptions {
  cheapModel?: string;
  frontierModel?: string;
}

/**
 * Engine 1: Zero-LLM deterministic router driven by runtime session signals,
 * context size, and cache temperature.
 */
export class HeuristicEngine implements DecisionEngine {
  readonly name = "heuristic";
  private readonly cheapModel: string;
  private readonly frontierModel: string;

  constructor(options: HeuristicOptions = {}) {
    this.cheapModel = options.cheapModel ?? "groq/openai/gpt-oss-120b";
    this.frontierModel = options.frontierModel ?? "google/gemini-4-hydrogen";
  }

  async suggest(features: SessionFeatures): Promise<EngineSuggestion> {
    // 1. Sub-tasks run in isolated fresh context; use cheap tier unless broad multi-file scope
    if (features.isSubtask) {
      if (features.subtaskFileCount > 4) {
        return {
          engine: this.name,
          model: this.frontierModel,
          tier: "frontier",
          effort: "medium",
          confidence: 0.78,
          reason: `Sub-task spans ${features.subtaskFileCount} files; escalating to frontier`,
        };
      }
      return {
        engine: this.name,
        model: this.cheapModel,
        tier: "cheap",
        effort: "low",
        confidence: 0.86,
        reason: "Isolated sub-task with narrow scope and cold cache",
      };
    }

    // 2. Step up strongly on repeated command/test failures, edit loops, or stalled turns
    if (
      features.consecutiveFailures >= 2 ||
      features.repeatedEditCount >= 2 ||
      features.turnsWithoutProgress >= 3
    ) {
      return {
        engine: this.name,
        model: this.frontierModel,
        tier: "frontier",
        effort: "high",
        confidence: 0.91,
        reason: `Stuck signal detected (failures=${features.consecutiveFailures}, repeatedEdits=${features.repeatedEditCount}, stalledTurns=${features.turnsWithoutProgress})`,
      };
    }

    // 3. Single failure: boost reasoning effort first before paying for a full model switch
    if (features.consecutiveFailures === 1) {
      return {
        engine: this.name,
        model: features.cacheWarm ? this.cheapModel : this.frontierModel,
        tier: features.cacheWarm ? "cheap" : "frontier",
        effort: "medium",
        confidence: 0.74,
        reason: features.cacheWarm
          ? "First command failure on warm cache; raising effort to medium before switching models"
          : "First command failure on cold cache; stepping up to frontier",
      };
    }

    // 4. Initial turn reconnaissance
    if (features.turnIndex === 0) {
      return {
        engine: this.name,
        model: this.cheapModel,
        tier: "cheap",
        effort: "medium",
        confidence: 0.76,
        reason: "Initial repository reconnaissance turn on cold cache",
      };
    }

    // 5. Healthy execution streak -> cheap tier, low effort when cleanStreak >= 2
    return {
      engine: this.name,
      model: this.cheapModel,
      tier: "cheap",
      effort: features.cleanStreak >= 2 ? "low" : "medium",
      confidence: 0.82,
      reason: `Normal execution (cleanStreak=${features.cleanStreak})`,
    };
  }
}
