# Known Gaps & Operational Limitations

This document records all known architectural, economic, implementation, and evaluation limitations in `routed-harness` (`POLICY.md` v1.1.0).

## 1. Free-Tier Quota Execution vs. Pay-As-You-Go Cost Modeling

- **Gap:** Benchmark evaluations were executed using free-tier API keys on Google AI Studio and Groq (`$0.00` actual invoice), while all routing decisions and `RESULTS.md` figures apply published December 2026 pay-as-you-go rates (`$0.33/$0.71` per 1M tokens for `groq/openai/gpt-oss-120b` and `$1.50/$7.50` per 1M tokens for `google/gemini-4-hydrogen`).
- **Impact:** Actual invoiced spend during evaluation is zero; reported dollar figures represent projected production spend at standard list prices rather than billed receipts.

## 2. Groq Free-Tier Throughput Cap (8,000 TPM / 200,000 TPD) & Google Daily RPD Cap

- **Gap:** Groq's free plan limits `openai/gpt-oss-120b` to **8,000 tokens per minute** and **200,000 tokens per day**, and Google AI Studio's free plan enforces strict daily/minute request caps.
- **Impact:** In `runs/A/` and `runs/B/`, every held-out trial terminated early with `HTTP 429` or `HTTP 413` once conversation context grew beyond `8,000` tokens on Groq or exhausted Google's daily quota (`retryDelay: 38949s`), resulting in `0 / 5` completed task solves on both baselines.

## 3. Prefix Token Estimation Drift Prior to Provider Response

- **Gap:** `CacheTracker` in `economics.ts` estimates the upcoming turn's prefix token count from the previous turn's reported `prompt + output` tokens (and uses fixed priors of `2,500` tokens on turn 0 and `<= 6,000` tokens after `session_compact`) rather than running provider-specific tokenizers (`SentencePiece` vs. `o200k` BPE).
- **Impact:** Pre-switch `stayCostUsd` and `switchCostUsd` estimates diverge from post-call `actualUsage` when large tool outputs enter context between turns (e.g., `2,500` estimated vs. `10,505` actual input tokens on Turn 5 of `decisions-2026-12-08T11-42-37-576Z-157.jsonl`).

## 4. Cross-Provider Thinking Block & Reasoning State Loss

- **Gap:** Pi drops model-specific thinking/reasoning blocks when switching providers (`google` <-> `groq`), and `openai/gpt-oss-120b` and `gemini-4-hydrogen` serialize reasoning traces differently.
- **Impact:** Escalating mid-loop forces the receiving model to infer prior intent solely from visible assistant messages and tool outputs, occasionally causing redundant file reads on the first turn after escalation.

## 5. Regex-Based Runtime Failure & Edit-Loop Heuristics

- **Gap:** `SignalTracker` (`signals.ts`) detects command failures via exit-code/stderr pattern matching (`FAIL`, `FAILED`, `AssertionError`, `Traceback`, non-zero exit codes) and tracks repeated edits using coarse 30-line buckets.
- **Impact:** Exploratory shell commands that legitimately exit non-zero (e.g., `grep` returning `1` on no matches) increment `consecutiveFailures` and can trigger premature escalation, whereas semantic bugs that pass syntax checks do not trigger step-up until tests fail.

## 6. Hosted Decision Engine Fallback & Classifier Latency

- **Gap:** `HostedEngine` (`engines/hosted.ts`) routes sanitized session feature JSON to `openai/gpt-oss-20b` on Groq (`2,500 ms` timeout) and falls back to local rules on HTTP/timeout errors.
- **Impact:** Hosted classification adds network round-trip latency and minor classifier token overhead per turn without inspecting raw code diffs.

## 7. Implicit Prompt Caching Parity Across Free and Paid Tiers

- **Gap:** Google AI Studio's free tier enforces stricter concurrency and cache eviction behavior than Paid Tier 1, and Groq applies its cached-input discount only on exact prefix matches `>= 1,024` tokens within its 5-minute TTL window.
- **Impact:** Observed cache hit rates on free-tier runs (`68.54%` on Config A, `25.45%` on Config B) may differ from steady-state Paid Tier 1 production traffic.

## 8. `index.ts` ↔ `economics.ts` / `telemetry.ts` Method-Signature Drift in Harbor Trials

- **Gap:** In `.pi/extensions/routed-harness/index.ts`, the lifecycle hooks call `cache.getState()`, `cache.getSummary()`, `logger.logDecision()`, `logger.finalizeOutcome()`, and `logger.formatReceipt(object)`, whereas `economics.ts` defines `cache.state()` and `telemetry.ts` defines `logger.recordDecision()`, `logger.finalizeTask()`, and `logger.formatReceipt(cacheState, configAModelId)`.
- **Impact:** As recorded in `runs/{A,B}/**/agent/pi.txt` (`FAILURES.md` F1), Pi threw `Extension error: cache.getState is not a function` inside Harbor containers, preventing `runs/Best/` from executing until those call signatures in `index.ts` are aligned.

## 9. Sub-Task Cost Hardcoded to `$0` & Flat YAML Loader Limitation

- **Gap:** `subagent.ts` passes `actualCostUsd: 0` to `logger.recordSubtask()` instead of pricing `cachedRead`, `uncachedInput`, and `output` tokens, and `loadPolicy()` in `policy.ts` parses top-level scalar `key: value` lines from `policy.yaml` while falling back to `defaultPolicy()` for nested blocks (`models`, `path_floors`, `step_up`, `step_down`).
- **Impact:** Sub-task USD spend is under-counted in `traces/` if `delegate_subtask` is invoked, and edits to nested blocks in `policy.yaml` require either JSON format or updating `defaultPolicy()` in `policy.ts`.

```[cite: 226]

```
