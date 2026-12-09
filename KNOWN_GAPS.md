# Known Gaps & Operational Limitations

This document records known architectural, economic, and evaluation limitations in `routed-harness` (`policy.yaml` v1.1.0).

## 1. Free-Tier Quota Execution vs. Pay-As-You-Go Cost Modeling

- **Gap:** Benchmark evaluations were executed using free-tier API keys on Google AI Studio and Groq ($0.00 actual invoice), while all routing decisions and `RESULTS.md` figures apply published December 2026 pay-as-you-go rates (`$0.33/$0.71` per 1M tokens for `groq/openai/gpt-oss-120b` and `$1.50/$7.50` per 1M tokens for `google/gemini-4-hydrogen`).
- **Impact:** Actual invoiced spend during evaluation is zero; reported dollar figures represent projected production spend at standard list prices rather than billed receipts.

## 2. Groq Free-Tier Throughput Cap (8,000 TPM / 200,000 TPD)

- **Gap:** Groq's free plan limits `openai/gpt-oss-120b` to **8,000 tokens per minute** and **200,000 tokens per day** (compared to 250,000 TPM on paid Developer accounts).
- **Impact:** When a main-session conversation prefix grows beyond 8,000 tokens, routing a main-session turn to Groq triggers `HTTP 429` rate-limit retries or inflates wall-clock latency. While isolated `delegate_subtask` calls keep prefixes small (~900–3,000 tokens), main-session cheap turns remain constrained by free-tier TPM limits.

## 3. Prefix Token Estimation Drift Prior to Provider Response

- **Gap:** `CacheTracker` in `economics.ts` estimates the upcoming turn's prefix token count from the previous turn's reported `prompt + output` tokens (and uses fixed heuristic priors of `2,500` tokens on turn 0 and `<= 6,000` tokens after `session_compact`) rather than running provider-specific tokenizers (`SentencePiece` for Gemini vs. `o200k` BPE for GPT-OSS).
- **Impact:** Pre-switch `stayCostUsd` and `switchCostUsd` estimates can diverge from post-call `actualUsage` when large tool outputs (such as test logs or `ripgrep` dumps) enter the context between decisions.

## 4. Cross-Provider Thinking Block & Reasoning State Loss

- **Gap:** Pi drops model-specific thinking/reasoning blocks when switching providers (`google` $\leftrightarrow$ `groq`), and `openai/gpt-oss-120b` and `gemini-4-hydrogen` serialize reasoning traces differently.
- **Impact:** Escalating from `gpt-oss-120b` to `gemini-4-hydrogen` mid-loop forces Gemini to infer prior intent solely from visible assistant messages and tool outputs, occasionally causing redundant file reads on the first turn after escalation.

## 5. Regex-Based Runtime Failure & Edit-Loop Heuristics

- **Gap:** `SignalTracker` (`signals.ts`) detects command failures via exit-code/stderr pattern matching (`FAILED`, `AssertionError`, `Traceback`, non-zero exit codes) and tracks repeated edits using coarse 30-line buckets.
- **Impact:** Exploratory shell commands that legitimately exit non-zero (e.g., `grep` returning exit code `1` on zero matches) can increment `consecutiveFailures` and trigger premature escalation, whereas semantic bugs that pass syntax checks (exit `0`) do not trigger step-up rules until test execution.

## 6. Hosted Decision Engine Fallback & Classifier Latency

- **Gap:** When `JEV_API_KEY` is not provisioned, `HostedEngine` (`engines/hosted.ts`) routes sanitized session feature JSON to a fast hosted LLM (`gemini-3.8-flash` / `gemini-4-hydrogen`) or falls back to `HeuristicEngine` on timeout (`2,500 ms`).
- **Impact:** Hosted classification adds network round-trip latency and minor token overhead per turn compared to the zero-LLM `HeuristicEngine`, without access to raw code diffs.

## 7. Implicit Prompt Caching Parity Across Free and Paid Tiers

- **Gap:** Google AI Studio's free tier enforces stricter concurrency and cache eviction behavior than Paid Tier 1, and Groq only applies its 50% cached-input discount on exact prefix matches within its 5-minute TTL window.
- **Impact:** Observed cache hit rates on free-tier benchmark runs may be lower than steady-state Paid Tier 1 production traffic.
