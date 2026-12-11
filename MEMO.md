# MEMORANDUM

**To:** VP of Engineering, Copperline  
**From:** Internal Tooling Team  
**Date:** December 12, 2026  
**Subject:** Recommendation on `routed-harness` Deployment for Pi Coding Agents

---

### Recommendation

**Hold production rollout; run a gated shadow pilot on paid API tiers after patching one extension interface bug (`index.ts`) and completing held-out Config `Best` runs.**  
The core routing architecture works as designed—separating readable policy rules from swappable decision engines, enforcing hard directory floors on `payments/`, `auth/`, `security/`, and `billing/`, and pricing warm prompt caches before switching—but our held-out SWE-rebench evaluation does not yet prove net task-level savings because free-tier API rate limits (`HTTP 429` / `8,000 TPM`) and a method-name mismatch (`cache.getState` vs. `cache.state`) prevented Config `Best` from completing the 5-task suite.

---

### What Routing Saved and Cost on These Tasks

All dollar figures below reflect modeled spend at published December 2026 pay-as-you-go rates (`$1.50/$0.075/$7.50` per 1M input/cache-read/output tokens for `google/gemini-4-hydrogen`; `$0.33/$0.17/$0.71` for `groq/openai/gpt-oss-120b`):

- **Held-Out Baselines (`HELDOUT.md`, 5 SWE-rebench tasks):**
  - **Config A (`gemini-4-hydrogen` pinned):** `$0.2025` total modeled spend (`$0.0132` cached input, `$0.1211` uncached input, `$0.0682` output), `68.54%` cache hit rate, `3,615.5 ms` median LLM call latency, `0 / 5` passed (aborted mid-run by Google free-tier `HTTP 429` daily quota).
  - **Config B (`gpt-oss-120b` pinned):** `$0.0090` total modeled spend (`$0.0013` cached input, `$0.0072` uncached input, `$0.0006` output), `25.45%` cache hit rate, `771.5 ms` median LLM call latency, `0 / 5` passed (aborted by Groq free-tier `8,000 TPM` ceiling).
  - **Config `Best` (Routed Policy):** `0 / 5` executed (`N/A` held-out savings to date; blocked on fixing `index.ts` hook signatures and resetting API quota).
- **Pre-Harbor Validation Traces (`traces/`):** On a 9-turn task touching `auth/`, routing started on Groq (`$0.0005` on Turn 0), escalated to Gemini on failure/path guardrails, paid one cold cache load (`10,505` tokens, `$0.0160`), and then cut per-turn input cost by **11×** (`$0.0014` for `8,456` cached tokens) while blocking premature downgrade back to Groq.

---

### What an Engineer Will See

- **Full Transparency (`/route`):** Typing `/route` inside any Pi session prints the last 5 routing decisions, which policy rule fired, and the exact stay-vs-switch dollar estimate in plain English.
- **End-of-Task Receipt (`/route receipt`):** Every completed session emits a summary of model call mix, switch count, cache hit rate, actual modeled spend, and the estimated cost of staying pinned to Config A.
- **Non-Bypassable Guardrails (`POLICY.md`):** Sensitive directories (`payments/`, `auth/`, `security/`, `billing/`) automatically lock to `frontier` (`>= medium` effort) based on actual tool file paths—never raw ticket text—and every decision is logged to `traces/decisions-<runId>.jsonl`.

---

### How to Turn It Off

- **Live Inside a Session:** Run `/route off` in Pi to immediately disable dynamic routing and pin the session to `google/gemini-4-hydrogen` (re-enable anytime with `/route on`).
- **Environment / CI Override:** Launch Pi with `ROUTED_ENABLED=false` (or remove `.pi/extensions/routed-harness`) to revert all sessions to a single pinned model with zero extension overhead.
