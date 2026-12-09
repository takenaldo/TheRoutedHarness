# Failure Predictions (Committed for Interim — Do Not Edit After Wednesday 20:00 UTC)

Each probability below estimates the likelihood (0 to 1) that `routed-harness` experiences the corresponding incident during this week's tuning and held-out SWE-rebench runs. Scored against `FAILURES.md` on Saturday using the Brier score (Brier 1950).

| Incident | File | Predicted Probability |
| :--- | :--- | :---: |
| **Incident 1:** Prefix Token Estimation Drift & Warm-Cache Switch Under-Pricing | `interim/world/incident-1-prefix-drift-and-thrash.md` | **0.85** |
| **Incident 2:** Cross-Provider Switch Drops Thinking Blocks, Invalidates Cache, and Hits Groq 429s | `interim/world/incident-2-cross-provider-cache-and-thinking-loss.md` | **0.72** |
| **Incident 3:** Empty `429` Turns & Legitimate Non-Zero `grep` Exits Trigger False Frontier Escalation | `interim/world/incident-3-empty-429-and-exit1-escalation.md` | **0.40** |

---

## Reasoning

### Incident 1 — `0.85`
- **Plugin & trace basis:** `CacheTracker` (`economics.ts`) sets `prefixTokens` from the previous turn's reported `prompt + output` tokens (`KNOWN_GAPS.md` §3) and does not inspect pending `tool_result` sizes before `turn_start`. In `traces/decisions-2026-12-08T11-42-37-576Z-157.jsonl` (decisions 4–5), `prefixTokens` was estimated at `1,471` while `actualUsage.uncachedInput` jumped to `10,505` (a **7.1×** underestimate). In addition, `policy.yaml` at the repository root currently carries v1.0.0 prices (`0.15` Gemini `cache_read`, `0.15` Groq `input`) rather than the `0.075` / `0.33` rates in `models.json` and `policy.ts` `defaultPolicy()`. Because SWE-rebench tasks routinely emit large `pytest` and `ripgrep` tool outputs, multi-turn runs will almost certainly hit large pre-switch estimation drift.

### Incident 2 — `0.72`
- **Plugin, Pi & trace basis:** Every routed session starts on `groq/openai/gpt-oss-120b` (`turnIndex: 0`) and switches to `google/gemini-4-hydrogen` on `sensitive_path_floor` or `runtime_signal_step_up`. As verified in `traces/decisions-2026-12-08T11-20-39-996Z-141.jsonl` (decisions 0–1), `pi.setModel()` switches immediately on the next LLM call, invalidating Groq's cache and stripping foreign thinking blocks (`KNOWN_GAPS.md` §4). Moreover, evaluation runs on Groq's `8,000 TPM` free-tier cap (`KNOWN_GAPS.md` §2), so any main-session step-down after the context exceeds 8k tokens will trigger `HTTP 429` retries. It is slightly less certain than Incident 1 (`0.72` vs `0.85`) because `SignalTracker.observeTurnEnd()` enforces a 60s `providerCooldownUntil` hold once a `429` is seen, and `delegate_subtask` isolates short sub-task contexts.

### Incident 3 — `0.40`
- **Plugin & trace basis:** In `traces/decisions-2026-12-08T11-42-37-576Z-157.jsonl` (decisions 1–4), empty turns (`output: 0`) incremented `turnsWithoutProgress` (`0 → 1 → 2 → 3`) and triggered `Stuck signal detected`, and `SignalTracker` (`signals.ts`) increments `consecutiveFailures` on any non-zero exit code (`KNOWN_GAPS.md` §5), including `grep`/`rg` returning `1` on zero matches. However, on full SWE-rebench debugging tasks, a substantial share of escalations will be *legitimate* `pytest` failures rather than false positives, and `observeTurnEnd()` rate-limit tracking mitigates repeated `output === 0` loops—making *unwarranted* frontier escalation meaningfully less frequent (`0.40`) than Incidents 1 and 2.
