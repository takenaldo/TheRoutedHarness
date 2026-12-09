import type { SessionFeatures } from "./engines/types.js";
import type { CacheState } from "./economics.js";

export interface TurnEndMeta {
  stopReason?: string;
  errorMessage?: string;
}

export class SignalTracker {
  private turnIndex = 0;
  private consecutiveFailures = 0;
  private repeatedEditCount = 0;
  private turnsWithoutProgress = 0;
  private cleanStreak = 0;
  private touchedPaths = new Set<string>();
  private editHistory: Array<{ file: string; lineBucket: number }> = [];

  private mutatingOrExecToolCalledThisTurn = false;
  private providerCooldownUntil = new Map<string, number>();
  private readonly defaultCooldownMs = 60_000;

  observeToolResult(event: unknown): void {
    const ev = event as {
      toolName?: string;
      name?: string;
      input?: Record<string, unknown>;
      args?: Record<string, unknown>;
      isError?: boolean;
      result?: { exitCode?: number; error?: string; content?: unknown };
      output?: string;
    };

    const tool = (ev.toolName ?? ev.name ?? "").toLowerCase();
    const input = ev.input ?? ev.args ?? {};

    // 1. Track touched file paths for sensitive-directory floors
    const candidatePath =
      (typeof input.path === "string" && input.path) ||
      (typeof input.file_path === "string" && input.file_path) ||
      (typeof input.target === "string" && input.target) ||
      null;

    if (candidatePath) {
      const normalized = candidatePath.replace(/^\.\/+/, "");
      this.touchedPaths.add(normalized);
    }

    if (tool === "bash" && typeof input.command === "string") {
      const sensitiveMatch = input.command.match(
        /(?:^|[\s"'`./])((?:payments|auth|security|billing)(?:\/[a-zA-Z0-9_./-]*)?)/
      );
      if (sensitiveMatch?.[1]) {
        this.touchedPaths.add(sensitiveMatch[1]);
      }
    }

    // 2. Detect command or test execution failures
    const exitCode =
      typeof ev.result?.exitCode === "number" ? ev.result.exitCode : undefined;
    const rawText = JSON.stringify(ev.result ?? ev.output ?? "");
    const isFailure =
      Boolean(ev.isError) ||
      (exitCode !== undefined && exitCode !== 0) ||
      /\b(FAIL|FAILED|AssertionError|Traceback \(most recent call last\)|Error:)\b/.test(
        rawText
      );

    if (isFailure) {
      this.consecutiveFailures += 1;
      this.cleanStreak = 0;
    } else {
      this.consecutiveFailures = 0;
      this.cleanStreak += 1;
    }

    // 3. Track repeated edits to the same file/region without an intervening passing test
    if (tool === "edit" || tool === "write") {
      this.mutatingOrExecToolCalledThisTurn = true;
      const file = candidatePath ?? "unknown";
      const lineNum =
        typeof input.start_line === "number"
          ? input.start_line
          : typeof lineFromInput(input) === "number"
          ? (lineFromInput(input) as number)
          : 0;
      const lineBucket = Math.floor(lineNum / 30);

      const priorMatches = this.editHistory.filter(
        (h) => h.file === file && Math.abs(h.lineBucket - lineBucket) <= 1
      ).length;

      this.editHistory.push({ file, lineBucket });
      this.repeatedEditCount = priorMatches + 1;
    } else if (tool === "bash") {
      this.mutatingOrExecToolCalledThisTurn = true;
      if (!isFailure) {
        this.editHistory = [];
        this.repeatedEditCount = 0;
      }
    }
  }

  observeTurnEnd(
    provider: string | undefined,
    usage?: Record<string, number>,
    meta?: TurnEndMeta,
    nowMs = Date.now()
  ): void {
    const outputTokens = usage?.output ?? usage?.completion_tokens ?? 0;
    const errText = meta?.errorMessage ?? "";
    const isRateLimitOrEmpty =
      outputTokens === 0 ||
      meta?.stopReason === "error" ||
      /\b(429|rate.?limit|quota|too many requests|overloaded|resource_exhausted)\b/i.test(
        errText
      );

    if (isRateLimitOrEmpty) {
      if (provider) {
        this.providerCooldownUntil.set(
          provider,
          nowMs + this.defaultCooldownMs
        );
      }
      this.mutatingOrExecToolCalledThisTurn = false;
      return;
    }

    // Pure reasoning stall: model generated output tokens without mutating files or running commands
    if (!this.mutatingOrExecToolCalledThisTurn) {
      this.turnsWithoutProgress += 1;
    } else {
      this.turnsWithoutProgress = 0;
    }

    this.mutatingOrExecToolCalledThisTurn = false;
  }

  getActiveCooldowns(nowMs = Date.now()): string[] {
    const active: string[] = [];
    for (const [provider, until] of this.providerCooldownUntil.entries()) {
      if (until > nowMs) {
        active.push(provider);
      } else {
        this.providerCooldownUntil.delete(provider);
      }
    }
    return active;
  }

  snapshot(cache: CacheState, nowMs = Date.now()): SessionFeatures {
    const currentTurn = this.turnIndex;
    this.turnIndex += 1;

    return {
      turnIndex: currentTurn,
      prefixTokens: cache.estimatedPrefixTokens,
      cacheWarm: cache.cacheWarm,
      secondsSinceLastCall: cache.secondsSinceLastCall,
      consecutiveFailures: this.consecutiveFailures,
      repeatedEditCount: this.repeatedEditCount,
      turnsWithoutProgress: this.turnsWithoutProgress,
      cleanStreak: this.cleanStreak,
      touchedPaths: Array.from(this.touchedPaths),
      isSubtask: false,
      subtaskFileCount: 0,
      spentUsdSoFar: cache.spentUsdSoFar,
      cooledDownProviders: this.getActiveCooldowns(nowMs),
    };
  }

  subtaskFeatures(
    params: { goal: string; files: string[]; constraints?: string },
    nowMs = Date.now()
  ): SessionFeatures {
    return {
      turnIndex: 0,
      prefixTokens: 1200,
      cacheWarm: false,
      secondsSinceLastCall: null,
      consecutiveFailures: 0,
      repeatedEditCount: 0,
      turnsWithoutProgress: 0,
      cleanStreak: 0,
      touchedPaths: params.files.map((f) => f.replace(/^\.\/+/, "")),
      isSubtask: true,
      subtaskFileCount: params.files.length,
      spentUsdSoFar: 0,
      cooledDownProviders: this.getActiveCooldowns(nowMs),
    };
  }
}

function lineFromInput(input: Record<string, unknown>): number | undefined {
  if (typeof input.line === "number") return input.line;
  if (typeof input.offset === "number") return input.offset;
  return undefined;
}
