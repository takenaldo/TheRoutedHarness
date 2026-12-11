# Observed Plugin & Evaluation Failures

This log records every failure observed across committed Harbor trials (`runs/A/`, `runs/B/`) and pre-Harbor local traces (`traces/decisions-*.jsonl`), mapped to the interim scenarios in `PREDICTIONS.md`.

---

## 1. Failure Inventory & Mapping to `PREDICTIONS.md`

### F1: Extension Lifecycle Interface / Method-Name Mismatch (`index.ts` vs. `economics.ts` / `telemetry.ts`)

- **Where Observed:** All 10 Harbor trial logs (`runs/A/**/**/agent/pi.txt` and `runs/B/**/**/agent/pi.txt`).
- **Symptom:** On `turn_start`, `turn_end`, and `agent_end`, Pi emitted:
  - `Extension error (/root/.pi/agent/extensions/routed-harness/index.ts): cache.getState is not a function`
  - `Extension error (/root/.pi/agent/extensions/routed-harness/index.ts): Cannot read properties of undefined (reading 'undefined')`
  - `Extension error (/root/.pi/agent/extensions/routed-harness/index.ts): logger.finalizeOutcome is not a function`
- **Root Cause:** `index.ts` was edited to call `cache.getState()`, `cache.getSummary()`, and `logger.finalizeOutcome()`, whereas `economics.ts` implements `cache.state()` and `telemetry.ts` implements `logger.finalizeTask()` and `logger.formatReceipt(cache.state(), ...)`.
- **Matched Scenario in `PREDICTIONS.md`:** **`takelearega2017-router-checkout-downgrade` (`o = 1`, predicted `p = 0.35`)** — an internal schema/method rename between modules caused silent routing degradation inside Harbor containers without crashing the host runner.

### F2: Free-Tier API Quota & TPM Exhaustion (`HTTP 429` / `HTTP 413`)

- **Where Observed:** All 10 Harbor trials (`runs/A/**`, `runs/B/**`) and pre-Harbor trace `traces/decisions-2026-12-08T11-42-37-576Z-157.jsonl` (turns 1–4 returned `output: 0`).
- **Symptom:**
  - Config A (`google/gemini-4-hydrogen`): Tasks 1–3 terminated mid-loop with `code: 429, status: "Too Many Requests"` (`retryDelay: 38949s`); Tasks 4–5 (`olofk__fusesoc-776_interface`, `sigma67__ytmusicapi-909_interface`) failed on Turn 0 with `0` tokens.
  - Config B (`groq/openai/gpt-oss-120b`): All 5 tasks failed within 1–5 turns with `429 rate_limit_exceeded` or `413 Request too large` against Groq's free-tier `8,000 TPM` cap.
- **Matched Scenario in `PREDICTIONS.md`:** **`takelearega2017-router-ledger-tier-drop` (`o = 1`, predicted `p = 0.65`)** — free-tier `HTTP 429` throttling and multi-hour `retryDelay` windows exceeded the 60s cooldown assumption and halted task execution.

### F3: Unfinalized Trailing Trace Record & Pre-Switch Prefix Underestimation

- **Where Observed:**
  - `traces/decisions-2026-12-08T10-41-27-676Z-9.jsonl` (`decisionIndex: 2` has `actualUsage: null, taskOutcome: null` because the process exited before `turn_end`/`agent_end` flushed).
  - `traces/decisions-2026-12-08T11-42-37-576Z-157.jsonl` (`decisionIndex: 5` estimated `prefixTokens: 2500` / `$0.002207` before the call, whereas `actualUsage` reported `10,505` uncached input tokens / `$0.016005` after tool outputs expanded the context).
- **Matched Scenario in `PREDICTIONS.md`:** No direct interim scenario match (`KNOWN_GAPS.md` §3).

### F4: Level 2 Sub-Task Cost Recorded as `$0.00`

- **Where Observed:** `.pi/extensions/routed-harness/subagent.ts` (`logger.recordSubtask({ ..., actualCostUsd: 0, cachedRead, uncachedInput, output })`).
- **Symptom:** Sub-task token counts are captured from child JSON events, but `actualCostUsd` is passed as literal `0` instead of multiplying by `decision`'s model prices.
- **Matched Scenario in `PREDICTIONS.md`:** No direct interim scenario match (`KNOWN_GAPS.md` §9).

---

## 2. Brier Score Evaluation Against `PREDICTIONS.md`

| Scenario                                    | Predicted ($p$) | Observed ($o$) | Squared Error $(p - o)^2$ | Outcome Summary                                                                                            |
| :------------------------------------------ | :-------------: | :------------: | :-----------------------: | :--------------------------------------------------------------------------------------------------------- |
| `takelearega2017-router-checkout-downgrade` |     `0.35`      |      `1`       |         `0.4225`          | Occurred via F1 (`index.ts` ↔ `economics.ts`/`telemetry.ts` interface rename drift)                        |
| `takelearega2017-router-iam-audit-bypass`   |     `0.10`      |      `0`       |         `0.0100`          | Did not occur; `sensitive_path_floor` held in `decisions-2026-12-08T11-20-39-996Z-141.jsonl` & `157.jsonl` |
| `takelearega2017-router-ledger-tier-drop`   |     `0.65`      |      `1`       |         `0.1225`          | Occurred via F2 (`HTTP 429` / `8,000 TPM` free-tier throttling across `runs/A` & `runs/B`)                 |

$$\text{Brier Score} = \frac{0.4225 + 0.0100 + 0.1225}{3} = \frac{0.5550}{3} = \mathbf{0.1850}$$
