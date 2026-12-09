import { spawn } from "node:child_process";
import type { PolicyDecision } from "./policy.js";
import type { TraceLogger } from "./telemetry.js";

export interface SubtaskParams {
  goal: string;
  files: string[];
  constraints?: string;
}

/**
 * Level 2 Routing: Spawns a fresh, isolated Pi session with a written specification
 * instead of inheriting the parent's full conversation history or thinking blocks.
 */
export async function runSubtask(
  params: SubtaskParams,
  decision: PolicyDecision,
  logger: TraceLogger,
  abortSignal?: AbortSignal
): Promise<{ content: Array<{ type: "text"; text: string }> }> {
  const specPrompt = [
    "You are executing an isolated sub-task with a fresh context.",
    `GOAL: ${params.goal}`,
    `RELEVANT FILES: ${
      params.files.length > 0 ? params.files.join(", ") : "none specified"
    }`,
    params.constraints ? `CONSTRAINTS: ${params.constraints}` : "",
    "Inspect only the relevant files, complete the goal concisely, and report exact findings or diffs.",
  ]
    .filter(Boolean)
    .join("\n");

  const args = [
    "-p",
    "--mode",
    "json",
    "--no-extensions",
    "--model",
    decision.model,
    "--thinking",
    decision.effort,
    specPrompt,
  ];

  return await new Promise((resolve) => {
    const child = spawn("pi", args, {
      cwd: process.cwd(),
      env: process.env,
      stdio: ["ignore", "pipe", "pipe"],
    });

    if (abortSignal) {
      abortSignal.addEventListener("abort", () => child.kill("SIGTERM"), {
        once: true,
      });
    }

    let stdout = "";
    let stderr = "";

    child.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString("utf-8");
    });

    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf-8");
    });

    child.on("close", (code) => {
      let finalAnswer = "";
      let cachedRead = 0;
      let uncachedInput = 0;
      let output = 0;

      for (const line of stdout.split("\n")) {
        const trimmed = line.trim();
        if (!trimmed.startsWith("{")) continue;
        try {
          const event = JSON.parse(trimmed) as {
            type?: string;
            message?: {
              role?: string;
              content?: Array<{ type?: string; text?: string }>;
            };
            usage?: {
              input?: number;
              output?: number;
              cacheRead?: number;
              cached_tokens?: number;
            };
          };

          if (
            event.type === "message_end" &&
            event.message?.role === "assistant"
          ) {
            const texts = (event.message.content ?? [])
              .filter((c) => c.type === "text" && c.text)
              .map((c) => c.text as string);
            if (texts.length > 0) {
              finalAnswer = texts.join("\n");
            }
          }

          if (event.usage) {
            cachedRead +=
              event.usage.cacheRead ?? event.usage.cached_tokens ?? 0;
            uncachedInput += event.usage.input ?? 0;
            output += event.usage.output ?? 0;
          }
        } catch {
          // Ignore non-JSON diagnostic lines
        }
      }

      const outcome =
        code === 0 ? "subtask_completed" : `subtask_exit_${code ?? "err"}`;
      logger.recordSubtask({
        features: {
          turnIndex: 0,
          prefixTokens: 900,
          cacheWarm: false,
          secondsSinceLastCall: Infinity,
          consecutiveFailures: 0,
          repeatedEditCount: 0,
          turnsWithoutProgress: 0,
          cleanStreak: 0,
          touchedPaths: params.files,
          isSubtask: true,
          subtaskFileCount: params.files.length,
          spentUsdSoFar: 0,
        },
        decision,
        actualCostUsd: 0,
        cachedRead,
        uncachedInput,
        output,
        outcome,
      });

      const responseText =
        finalAnswer ||
        (code === 0
          ? "Sub-task completed with no text output."
          : `Sub-task failed (exit ${code}): ${stderr.slice(0, 500)}`);

      resolve({
        content: [
          {
            type: "text",
            text: `[Sub-task routed to ${decision.model} (${decision.effort})]\n${responseText}`,
          },
        ],
      });
    });
  });
}
