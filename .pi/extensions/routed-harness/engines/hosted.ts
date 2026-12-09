import type {
  DecisionEngine,
  EngineSuggestion,
  ModelTier,
  SessionFeatures,
  ThinkingLevel,
} from "./types.js";

export interface HostedEngineOptions {
  cheapModel: string;
  frontierModel: string;
  endpointUrl?: string;
  apiKey?: string;
  routerModel?: string;
  timeoutMs?: number;
}

const VALID_EFFORTS: ReadonlySet<ThinkingLevel> = new Set([
  "off",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
]);

export class HostedEngine implements DecisionEngine {
  readonly name = "hosted";
  private readonly cheapModel: string;
  private readonly frontierModel: string;
  private readonly endpointUrl: string;
  private readonly apiKey: string;
  private readonly routerModel: string;
  private readonly timeoutMs: number;

  constructor(opts: HostedEngineOptions) {
    this.cheapModel = opts.cheapModel;
    this.frontierModel = opts.frontierModel;
    this.endpointUrl =
      opts.endpointUrl ??
      process.env.HOSTED_ROUTER_URL ??
      "https://api.groq.com/openai/v1/chat/completions";
    this.apiKey =
      opts.apiKey ??
      process.env.HOSTED_ROUTER_API_KEY ??
      process.env.GROQ_API_KEY ??
      "";
    this.routerModel =
      opts.routerModel ??
      process.env.HOSTED_ROUTER_MODEL ??
      "openai/gpt-oss-20b";
    this.timeoutMs = opts.timeoutMs ?? 2500;
  }

  async suggest(features: SessionFeatures): Promise<EngineSuggestion> {
    if (!this.apiKey) {
      return this.fallback(
        features,
        "No HOSTED_ROUTER_API_KEY or GROQ_API_KEY set; using safe default"
      );
    }

    const systemPrompt = [
      "You are a routing classifier for a software-engineering agent.",
      "Choose between two tiers: 'cheap' (fast execution) and 'frontier' (deep reasoning).",
      "Prefer 'cheap' unless runtime signals show failures, edit loops, stalled turns, or >4 subtask files.",
      "Return ONLY valid JSON with keys: tier ('cheap'|'frontier'), effort ('low'|'medium'|'high'), confidence (0..1), reason (short string).",
    ].join(" ");

    const userPayload = JSON.stringify({
      turnIndex: features.turnIndex,
      prefixTokens: features.prefixTokens,
      cacheWarm: features.cacheWarm,
      consecutiveFailures: features.consecutiveFailures,
      repeatedEditCount: features.repeatedEditCount,
      turnsWithoutProgress: features.turnsWithoutProgress,
      cleanStreak: features.cleanStreak,
      isSubtask: features.isSubtask,
      subtaskFileCount: features.subtaskFileCount,
      spentUsdSoFar: Number(features.spentUsdSoFar.toFixed(4)),
    });

    try {
      const response = await fetch(this.endpointUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${this.apiKey}`,
        },
        body: JSON.stringify({
          model: this.routerModel,
          temperature: 0,
          max_tokens: 120,
          response_format: { type: "json_object" },
          messages: [
            { role: "system", content: systemPrompt },
            { role: "user", content: userPayload },
          ],
        }),
        signal: AbortSignal.timeout(this.timeoutMs),
      });

      if (!response.ok) {
        return this.fallback(
          features,
          `Hosted router HTTP ${response.status}; falling back safely`
        );
      }

      const data = (await response.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const rawContent = data.choices?.[0]?.message?.content;
      if (!rawContent) {
        return this.fallback(features, "Hosted router returned empty content");
      }

      const parsed = JSON.parse(rawContent) as {
        tier?: string;
        effort?: string;
        confidence?: number;
        reason?: string;
      };

      const tier: ModelTier = parsed.tier === "frontier" ? "frontier" : "cheap";
      const effort: ThinkingLevel = VALID_EFFORTS.has(
        parsed.effort as ThinkingLevel
      )
        ? (parsed.effort as ThinkingLevel)
        : tier === "frontier"
        ? "high"
        : "medium";
      const confidence =
        typeof parsed.confidence === "number"
          ? Math.max(0, Math.min(1, parsed.confidence))
          : 0.75;

      return {
        engine: this.name,
        model: tier === "frontier" ? this.frontierModel : this.cheapModel,
        tier,
        effort,
        confidence,
        reason:
          typeof parsed.reason === "string" && parsed.reason.trim()
            ? `[${this.routerModel}] ${parsed.reason.trim()}`
            : `[${this.routerModel}] Hosted classification (${tier})`,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return this.fallback(features, `Hosted router error (${msg})`);
    }
  }

  private fallback(
    features: SessionFeatures,
    reason: string
  ): EngineSuggestion {
    const useFrontier =
      features.consecutiveFailures >= 2 ||
      features.repeatedEditCount >= 2 ||
      features.turnsWithoutProgress >= 3 ||
      (features.isSubtask && features.subtaskFileCount > 4);

    return {
      engine: this.name,
      model: useFrontier ? this.frontierModel : this.cheapModel,
      tier: useFrontier ? "frontier" : "cheap",
      effort: useFrontier ? "high" : "medium",
      confidence: 0.5,
      reason,
    };
  }
}
