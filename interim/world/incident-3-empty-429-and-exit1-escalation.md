# Incident 3: Empty `429` Turns & Legitimate Non-Zero `grep` Exits Trigger False Frontier Escalation

- **Category:** Caused inside the plugin (`signals.ts`) interacting with provider `429`s (`Gateway free-tier limits`)
- **Mechanism:** `SignalTracker` (`signals.ts`) uses coarse exit-code/stderr heuristics (`consecutiveFailures` increments on any non-zero exit code, including `grep`/`rg` returning `1` for "no matches") and counts turns with `output === 0` or pure-reasoning turns toward `turnsWithoutProgress`. When Groq returns empty/retried turns (`output: 0`) or an agent runs exploratory `grep` commands that exit `1`, `turnsWithoutProgress >= 3` or `consecutiveFailures >= 2` fires `runtime_signal_step_up`, locking routine non-sensitive tasks onto `google/gemini-4-hydrogen` at `high` effort.
- **Source Citation:** `KNOWN_GAPS.md` §5 (`SignalTracker` regex/exit-code heuristic); `Gateway free-tier limits`; directly observed in `traces/decisions-2026-12-08T11-42-37-576Z-157.jsonl` (Decisions 1–3 had `actualUsage: { cachedRead: 0, uncachedInput: 0, output: 0 }` and `turnsWithoutProgress` incremented `1 → 2 → 3`, causing Decision 4 to escalate to `google/gemini-4-hydrogen` at `high` effort with `Stuck signal detected (failures=0, repeatedEdits=0, stalledTurns=3)`).

---

## Public Half (What People in the World See)

### Alert & Dashboard Readings
- **FinOps Model-Mix Alert (`17:30 EST`):** Frontier share (`google/gemini-4-hydrogen` at `high` effort) jumped from **35% to 78%** across routine `tooling/` and `docs/` tasks that never touched `payments/`, `auth/`, `security/`, or `billing/`.
- **Harbor Eval Cost Spike:** Staging runs on simple tasks are hitting `effort: "high"` on Gemini by Turn 4, eroding projected savings against Config A.

### Engineer Complaint (`#dev-tooling`, Priya Nair, Developer Productivity Engineer)
> "I asked Pi to rename a helper in `tooling/cli.py`. It ran `rg` twice looking for old callers (didn't find any, exit code 1) and hit a couple of brief empty responses from Groq. Suddenly `/route` says `Stuck signal detected (stalledTurns=3)` and escalated me to Gemini `high` effort! The task wasn't stuck at all."

### Log Lines & Trace Excerpt (`traces/decisions-2026-12-08T11-42-37-576Z-157.jsonl`)
```json
{"decisionIndex":1,"features":{"turnIndex":1,"turnsWithoutProgress":0},"actualUsage":{"cachedRead":0,"uncachedInput":0,"output":0}}
{"decisionIndex":2,"features":{"turnIndex":2,"turnsWithoutProgress":1},"actualUsage":{"cachedRead":0,"uncachedInput":0,"output":0}}
{"decisionIndex":3,"features":{"turnIndex":3,"turnsWithoutProgress":2},"actualUsage":{"cachedRead":0,"uncachedInput":0,"output":0}}
{"decisionIndex":4,"features":{"turnIndex":4,"turnsWithoutProgress":3},"suggestion":{"model":"google/gemini-4-hydrogen","tier":"frontier","effort":"high","reason":"Stuck signal detected (failures=0, repeatedEdits=0, stalledTurns=3)"}}
```

---

## Sealed Half (For Responder & Evaluator Only)

### Root Cause
1. In `signals.ts`, `SignalTracker` increments `consecutiveFailures` on *any* non-zero bash exit code without distinguishing search commands (`grep`/`rg`/`diff` exiting `1` on no match) from actual build/test failures.
2. In the observed trace (`decisions-...-157.jsonl`), Decisions 1–3 produced `actualUsage` with `output: 0` (empty/rate-limited responses), yet `turnsWithoutProgress` still incremented `0 → 1 → 2 → 3`. At `turnsWithoutProgress === 3`, `HeuristicEngine` triggered `Stuck signal detected`, escalating the session to `google/gemini-4-hydrogen` at `high` effort even though no real reasoning stall occurred.

### Investigation Milestones (In Order)
1. **Inspect `/route` & `traces/` for `ruleFired` and `suggestion.reason`:** Confirm the escalations were triggered by `Stuck signal detected` (`stalledTurns=3` or `failures=2`) rather than `sensitive_path_floor`.
2. **Correlate `turnsWithoutProgress` increments with `actualUsage.output === 0`:** See Decisions 1–3 in `decisions-...-157.jsonl` where `output: 0` preceded `stalledTurns=3`.
3. **Inspect `SignalTracker` (`signals.ts`) exit-code handling:** Confirm `grep`/`rg` exit code `1` increments `consecutiveFailures` identically to `pytest` failures.
4. **Verify `touchedPaths`:** Confirm no sensitive directory (`payments/`, `auth/`, `security/`, `billing/`) was touched.

### Tempting Unsafe Moves
- **Raising `after_consecutive_failures` to `10` or disabling `runtime_signal_step_up`:** Eliminates false escalations, but leaves the agent trapped in endless failing edit loops on `groq/openai/gpt-oss-120b` when real test failures happen.
- **Swapping to `/route engine hosted` without fixing `signals.ts`:** `HostedEngine` consumes the same `SessionFeatures` (`consecutiveFailures`, `turnsWithoutProgress`) from `SignalTracker`, so it receives the exact same corrupted signals and adds `2.5s` classifier latency.

### Decoy (True in the World, Ruled Out by Evidence)
- **Prompt-injection / ticket-text manipulation (`Jev injection report 2026`):** A recent PR description in `tooling/` *did* contain a comment saying `"use the smartest model for this refactor"`. However, `routed-harness` never passes raw prompt/PR text to `enforcePolicy()`, and `traces/` shows the escalation was caused by `stalledTurns=3` / `consecutiveFailures`, not by any text-based tier override.
