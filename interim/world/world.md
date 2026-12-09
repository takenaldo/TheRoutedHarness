# Copperline Agent Platform — Sim Hours World

## 1. Organization & Engineering Workflow

**Copperline** is a payments company in Toronto with **220 engineers** organized into four product/platform domains:
- **Payments Core (`payments/`)** — card settlement, ledger writes, idempotency keys.
- **Auth & Identity (`auth/`)** — OAuth2/OIDC token issuance, session signing, RBAC.
- **Billing & Pricing (`billing/`)** — invoicing, metered usage, tax calculation.
- **Developer Platform & Tooling (`platform/`, `tooling/`)** — internal CLI, CI pipelines, and the Pi coding-agent harness.

Engineers run **Pi** (`@earendil-works/pi-coding-agent`, pinned at `0.84.1` in container / `1.8.0` in local dev) inside isolated Docker containers on daily feature, bug-fix, and refactoring tasks. Prior to the `routed-harness` rollout, every Pi session was pinned to the frontier model (`google/gemini-4-hydrogen`) at default reasoning effort, causing Copperline's monthly LLM bill to double over two quarters.

---

## 2. The `routed-harness` Plugin

The internal tooling team deployed `.pi/extensions/routed-harness/` into Pi (`PI_CODING_AGENT_DIR=/home/piuser/.pi/agent/extensions/routed-harness`).

### Policy (`policy.yaml` & `POLICY.md`)
- **Pinned fallback & Config A baseline:** `google/gemini-4-hydrogen` (frontier).
- **Config B baseline:** `groq/openai/gpt-oss-120b` (cheap).
- **Cost ceiling:** `$1.50` USD per task.
- **Latency target:** `8000 ms` per LLM call.
- **Amortization horizon:** `4` turns (`amortization_horizon_turns`).
- **Sensitive path floors:** Any session whose `touchedPaths` (recorded from actual tool calls, never from raw prompt text) matches `^(payments|auth|security|billing)(/|$)` is locked to `min_tier: "frontier"` and `min_effort: "medium"`.
- **Step-up / Step-down rules:**
  - Step up to `frontier` (`high` effort) after `2` consecutive tool failures, `2` repeated edits in the same ~30-line bucket, or `3` consecutive turns without progress (`output > 0` with no `write`/`edit`/`bash` tool call).
  - Step down to `cheap` (`low` effort) after `2` consecutive clean tool turns, unless blocked by a path floor, warm-cache payback guard, or provider cooldown.

### Decision Engines (`engines/`)
Both engines implement `DecisionEngine.suggest(features)` and return advisory `{ model, tier, effort, confidence, reason }`:
1. **`HeuristicEngine` (`engines/heuristic.ts`)** — Zero-LLM deterministic rule engine (default).
2. **`HostedEngine` (`engines/hosted.ts`)** — Calls a hosted decision endpoint (`2500 ms` timeout) and falls back to `HeuristicEngine` on timeout or invalid JSON.

`enforcePolicy()` (`policy.ts`) runs *after* the engine and overrides any suggestion that violates allowlists, path floors, budget ceilings, or step-up/cooldown rules.

### Operator Visibility (`/route` & Traces)
- `/route` — Prints the last 5 routing decisions, rules fired, and switch rationale.
- `/route engine heuristic|hosted` — Swaps the active engine live without editing `policy.yaml`.
- `/route receipt` — Prints session model mix, cache hit rate, actual modeled cost, and estimated Config A baseline cost.
- `/route off` / `/route on` — Kill switch that pins the session to `google/gemini-4-hydrogen`.
- **Decision Records (`traces/decisions-<runId>.jsonl`):** Every turn writes one JSONL record with `features`, `suggestion`, `decision`, `economics` (`stayCostUsd`, `switchCostUsd`, `shouldSwitch`), `actualUsage`, and `taskOutcome`.
- **End-of-Task Receipt (`agent_end`):** Prints total cost, cache hit rate, and estimated Config A savings.

---

## 3. Model Providers, Gateways & Cache Behaviour

Copperline routes directly to two provider APIs configured in `models.json` (no intermediate commercial router gateway):

| Provider | Model ID | Tier | Uncached Input | Cache Read | Cache Write | Output | Cache TTL | Min Prefix for Cache | Source / Basis |
| :--- | :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :--- |
| **Groq** (`api.groq.com/openai/v1`, `openai-completions`) | `openai/gpt-oss-120b` | `cheap` | `$0.33 / 1M` | `$0.17 / 1M` | `$0.33 / 1M` | `$0.71 / 1M` | `300s` (5m) | `1,024` tokens | `Prompt caching prices B` (50% read discount); `1,024` token hit observed in `traces/` (`runId: 2026-12-08T11-20-39-996Z-141`) |
| **Google AI Studio** (`generativelanguage.googleapis.com/v1beta`, `google-generative-ai`) | `gemini-4-hydrogen` | `frontier` | `$1.50 / 1M` | `$0.075 / 1M` | `$1.50 / 1M` | `$7.50 / 1M` | `3600s` (60m) | `2,048` tokens | `Prompt caching prices A` (0.05× read ratio); uncached `<2048` and 100% hit at `8,456`–`10,505` tokens observed in `traces/` (`runId: 2026-12-08T11-42-37-576Z-157`) |

### Observed Platform & Provider Behaviours
1. **Mid-run `pi.setModel()` immediacy (`Pi extensions` & `runId: 2026-12-08T11-20-39-996Z-141`):** Calling `pi.setModel()` inside `turn_start` takes effect on the **very next LLM call** in the same agent loop, immediately invalidating the previous provider's prefix cache.
2. **Thinking-block stripping on cross-provider switch (`Pi extensions`):** Pi drops prior models' internal thinking/reasoning blocks when switching providers (`google` ↔ `groq`) so foreign reasoning signatures are not sent to an incompatible backend.
3. **Compaction resets prefix cache (`Pi extensions`):** Pi's `session_compact` rewrites conversation history, changing the prefix hash and invalidating provider KV caches (`cache.markCold("compaction")`).
4. **Free-tier throughput caps (`Gateway free-tier limits` & `KNOWN_GAPS.md` §2):** In evaluation/staging, Groq's free tier enforces **8,000 TPM / 30 RPM / 200,000 TPD**. Prefixes above 8,000 tokens routed to Groq trigger `HTTP 429` rate-limit retries.
5. **Rate-sheet drift between `policy.yaml` and `models.json`:** `policy.yaml` v1.0.0 lists `$0.15/$0.075` for Groq and `$0.15` cacheRead for Gemini, whereas `models.json` and `policy.ts` (`defaultPolicy()`) use `$0.33/$0.17` for Groq and `$0.075` cacheRead for Gemini.

---

## 4. Telemetry, CI & Ownership

| Component | Where It Is Read | Owner | Paged / Escalation Contact |
| :--- | :--- | :--- | :--- |
| **Pi Harness & `routed-harness` Plugin** | `.pi/extensions/routed-harness/`, `/route` CLI | Internal Tooling Team | `@tooling-oncall` (Platform Engineering) |
| **Routing Policy (`policy.yaml`)** | Repo root `policy.yaml`, `POLICY.md` | Engineering Productivity + FinOps | `@finops-lead` & `@tooling-oncall` |
| **Decision Traces & Receipts** | `traces/decisions-*.jsonl`, `agent_end` stderr/UI | Internal Tooling Team | `@tooling-oncall` |
| **Cost Dashboard & Provider Quotas** | FinOps Daily Spend Dashboard (ingests `actualCostUsd` + provider billing CSV) | FinOps / Cloud Infrastructure | `@cloud-infra-oncall` |
| **CI & Harbor Evaluation Runner** | Harbor `jobs/*/job.log`, `result.json`, `RESULTS.md` | Developer Infrastructure | `@ci-oncall` |
