# MEMORANDUM

**To:** VP of Engineering, Copperline  
**From:** Internal Tooling Team  
**Date:** December 12, 2026  
**Subject:** Recommendation on `routed-harness` Deployment for Pi Coding Agents

---

### Recommendation

**Hold general production rollout; run a gated shadow pilot on paid API tiers after patching one extension interface bug (`index.ts`) and re-running Config `Best` on `HELDOUT.md`.**  
The routing architecture works as designed—separating readable policy rules (`POLICY.md` `v1.1.0`) from swappable decision engines, enforcing hard directory floors on `payments/`, `auth/`, `security/`, and `billing/`, and pricing warm prompt caches before switching—but our 15-trial Harbor evaluation does not yet prove multi-provider task-level savings because a method-name mismatch in `index.ts` (`cache.getState` vs. `cache.state`) prevented `runs/Best/` from executing model switches (`0` switches) and free-tier API rate limits (`HTTP 429` / `8,000 TPM`) truncated all runs before task completion (`0 / 5` passed).

---

### What Routing Saved and Cost on These Tasks

All dollar figures below reflect modeled spend at published December 2026 pay-as-you-go rates (`$1.50/$0.075/$7.50` per 1M input/cache-read/output tokens for `google/gemini-4-hydrogen`; `$0.33/$0.17/$0.71` for `groq/openai/gpt-oss-120b`):

- **Held-Out Harbor Benchmark (`HELDOUT.md`, 5 `swe-rebench` tasks, 15 trials):**
  - **Config A (`google/gemini-4-hydrogen` pinned):** `$0.2025` total modeled spend (`$0.0132` cached input on `175,838` tokens, `$0.1211` uncached input on `80,725` tokens, `$0.0682` output on `9,099` tokens), `68.54%` cache hit rate, `3,619.0 ms` median LLM call latency (`22` completed calls), `0 / 5` passed (aborted mid-run by Google free-tier `HTTP 429` daily quota).
  - **Config B (`groq/openai/gpt-oss-120b` pinned):** `$0.0090` total modeled spend (`$0.0013` cached input on `7,424` tokens, `$0.0072` uncached input on `21,743` tokens, `$0.0006` output on `814` tokens), `25.45%` cache hit rate, `786.0 ms` median LLM call latency (`12` completed calls), `0 / 5` passed (aborted by Groq free-tier `8,000 TPM` ceiling).
  - **Config `Best` (`pi-routed` / `routed-harness`):** `$0.1120` total modeled spend (`$0.0059` cached input on `79,310` tokens, `$0.0915` uncached input on `60,968` tokens, `$0.0146` output on `1,946` tokens) — **`44.70%` lower spend (`-$0.0905`) than Config A** across the same `22` completed calls, with `56.54%` cache hit rate and `4,234.0 ms` median LLM latency, but `0` executed model switches due to the `index.ts` hook bug (`FAILURES.md` F1) and `0 / 5` passed due to `HTTP 429` quota exhaustion.
- **Pre-Harbor Validation Traces (`traces/`):** On a 9-turn task touching `auth/`, routing started on Groq (`$0.0005` on Turn 0), escalated to Gemini on failure/path guardrails, paid one cold cache load (`10,505` tokens, `$0.0160`), and then cut per-turn input spend by **11.08×** (`$0.0014` for `8,456` cached tokens) while blocking premature downgrade back to Groq.

---

### What an Engineer Will See

- **Full Transparency (`/route`):** Typing `/route` inside any Pi session prints the active engine, the last 5 routing decisions, which policy rule fired, and the exact stay-vs-switch dollar estimate in plain English.
- **End-of-Task Receipt (`/route receipt`):** Every completed session emits a summary of model call mix, switch count, cache hit rate, actual modeled spend, and the estimated cost of staying pinned to Config A.
- **Non-Bypassable Guardrails (`POLICY.md`):** Sensitive directories (`payments/`, `auth/`, `security/`, `billing/`) automatically lock to `frontier` (`>= medium` effort) based on actual tool file paths—never raw ticket text—and every decision is logged to `traces/decisions-<runId>.jsonl`.

---

### How to Turn It Off

- **Live Inside a Session:** Run `/route off` in Pi to immediately disable dynamic routing and pin the session to `google/gemini-4-hydrogen` (re-enable anytime with `/route on`).
- **Environment / CI Override:** Launch Pi with `ROUTED_ENABLED=false` (or remove `.pi/extensions/routed-harness`) to revert all sessions to a single pinned model with zero extension overhead.
