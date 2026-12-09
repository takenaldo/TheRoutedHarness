# Routed Harness — Multi-Provider LLM Routing Extension for Pi

`routed-harness` is a custom routing extension for `@earendil-works/pi-coding-agent` that dynamically routes coding turns and isolated sub-tasks across a zero-card multi-provider model pool (`groq/openai/gpt-oss-120b` and `google/gemini-4-hydrogen`) governed by a declarative YAML policy (`policy.yaml`) and cache-aware switch economics.

---

## 1. Repository Structure & File Manifest

```text
/workspace
├── .env                                   # API keys (GROQ_API_KEY, GEMINI_API_KEY)
├── Dockerfile                             # Container environment for Pi & Harbor evaluation
├── package.json                           # Project dependencies & build/eval scripts
├── tsconfig.json                          # TypeScript configuration
├── models.json                            # Pi provider & model definitions (Groq + Google)
├── policy.yaml                            # Declarative routing policy (v1.1.0)
├── DESIGN.md                              # Architecture, cache dynamics & platform verification
├── POLICY.md                              # Human-readable policy specification & rate sheet
├── RESULTS.md                             # Benchmark comparison across Config A, B, and C
├── traces/                                # Per-session JSONL routing decision logs
│   └── decisions-<runId>.jsonl
└── .pi/
    └── extensions/
        └── routed-harness/
            ├── index.ts                   # Pi lifecycle hooks, /route command & model switching
            ├── policy.ts                  # Authoritative post-engine policy & guardrail enforcement
            ├── economics.ts               # Cache state tracking & pre-switch cost estimation
            ├── signals.ts                 # Runtime failure/edit-loop extraction & 60s cooldowns
            ├── telemetry.ts               # Atomic JSONL trace logger & end-of-task cost receipts
            ├── subagent.ts                # Level 2 isolated sub-task runner (delegate_subtask)
            └── engines/
                ├── types.ts               # Shared TypeScript interfaces for engines & features
                ├── heuristic.ts           # Zero-LLM deterministic routing engine
                └── hosted.ts              # Hosted LLM classifier engine (openai/gpt-oss-20b)
```

---

## 2. Model Pool & Pricing Sheet

Configured in `models.json` and governed by `policy.yaml` (`v1.1.0`):

| Role | Provider & Model ID | Tier | Input ($/1M) | Cache Read ($/1M) | Cache Write ($/1M) | Output ($/1M) | Cache TTL |
| :--- | :--- | :--- | ---: | ---: | ---: | ---: | ---: |
| **Execution Worker** | `groq/openai/gpt-oss-120b` | `cheap` | `$0.33` | `$0.17` | `$0.33` | `$0.71` | `300s` |
| **Frontier Reasoning** | `google/gemini-4-hydrogen` | `frontier` | `$1.50` | `$0.075` | `$1.50` | `$7.50` | `3,600s` |
| **Hosted Classifier** | `groq/openai/gpt-oss-20b` | *Router only* | `$0.17` | — | — | `$0.36` | — |

---

## 3. Environment Setup

Create a `.env` file in the repository root with your API keys:

```bash
GROQ_API_KEY=gsk_...
GEMINI_API_KEY=AIza...

# Optional overrides for HostedEngine (defaults to Groq openai/gpt-oss-20b)
HOSTED_ROUTER_URL=https://api.groq.com/openai/v1/chat/completions
HOSTED_ROUTER_API_KEY=$GROQ_API_KEY
HOSTED_ROUTER_MODEL=openai/gpt-oss-20b

# Optional startup engine selection ("heuristic" | "hosted")
ROUTED_ENGINE=heuristic
```

Ensure `models.json` is copied into Pi's agent configuration directory inside your container:

```bash
mkdir -p ~/.pi/agent
cp /workspace/models.json ~/.pi/agent/models.json
pi --list-models | grep -E "google|groq"
```

---

## 4. Core Scripts & Commands

### Type-Checking & Build Verification
Validate TypeScript types across the extension before starting a session:

```bash
npx tsc --noEmit
```

### Running Pi Interactively & Headlessly
* **Interactive session (with extension auto-discovered from `.pi/extensions/`):**
  ```bash
  pi -a
  ```
* **Single-prompt headless JSON mode (used for scripted tests and Harbor trials):**
  ```bash
  pi -a -p --mode json "Create billing/invoice_calc.py and verify it with python3."
  ```

### Interactive `/route` Slash Commands
Inside an interactive `pi -a` session, engineers can inspect, reconfigure, or disable routing live:

| Command | Action |
| :--- | :--- |
| `/route` | Displays the last 5 routing decisions, rules fired, and switch rationale in plain English. |
| `/route engine heuristic` | Switches to the zero-LLM deterministic rule engine (`HeuristicEngine`). |
| `/route engine hosted` | Switches to the hosted LLM router (`HostedEngine` via `openai/gpt-oss-20b`) with immediate local rule fallback on errors or timeouts (`>2,500ms`). |
| `/route receipt` | Prints the current session's model mix, cache hit rate, actual USD spend, and estimated Config A baseline cost. |
| `/route off` | **Kill switch:** Disables dynamic routing and pins the session to `pinned_fallback_model` (`google/gemini-4-hydrogen`). |
| `/route on` | Re-enables dynamic routing after `/route off`. |

### Inspecting JSONL Decision Traces
Every session writes an atomic per-turn trace to `traces/decisions-<runId>.jsonl`. Use `jq` to audit routing decisions, cache hits, and per-turn costs:

```bash
# View turn-by-turn model choices, rules fired, cache reads, and USD costs for the latest run
cat "$(ls -t traces/decisions-*.jsonl | head -n 1)" | jq '{
  turn: .decisionIndex,
  level: .level,
  engine: .suggestion.engine,
  model: .decision.model,
  effort: .decision.effort,
  rule: .decision.ruleFired,
  forced: .decision.forcedByGuardrail,
  cachedRead: .actualUsage.cachedRead,
  uncachedInput: .actualUsage.uncachedInput,
  costUsd: .actualUsage.actualCostUsd
}'
```

---

## 5. Policy Rules & Guardrails (`policy.yaml` & `policy.ts`)

Decision engines (`HeuristicEngine` and `HostedEngine`) are strictly **advisory**. `enforcePolicy()` runs after every engine suggestion and enforces the following precedence order:

1. **Allowlist & Latency Cap:** Rejects models not listed in `policy.yaml` and caps reasoning effort if `latency_target_ms < 5000`.
2. **Per-Task Cost Ceiling (`cost_ceiling_usd_per_task: 1.50`):** Forces a downgrade to `groq/openai/gpt-oss-120b` (`low` effort) once `spentUsdSoFar >= $1.50` (`ruleFired: "cost_ceiling_downgrade"`).
3. **Sensitive Path Floor (`sensitive_path_floor`):** Forces `google/gemini-4-hydrogen` at `>= medium` effort whenever any tool touches a path matching `^(payments|auth|security|billing)(/|$)`. Raw prompt text is ignored to prevent prompt-injection routing manipulation.
4. **Runtime Signal Step-Up (`runtime_signal_step_up`):** Escalates to `google/gemini-4-hydrogen` (`high` effort) when any session struggle signal trips:
   * `consecutiveFailures >= 2` (non-zero exit codes or test tracebacks)
   * `repeatedEditCount >= 2` (repeated edits to the same ~30-line region without a passing command)
   * `turnsWithoutProgress >= 3` (turns producing `output > 0` tokens without mutating files or running commands)
5. **Clean-Streak Step-Down (`clean_streak_step_down`):** Steps back down from frontier to `groq/openai/gpt-oss-120b` (`low` effort) after `2` consecutive non-failing turns (`cleanStreak >= 2`), unless blocked by a sensitive path floor or a provider cooldown.
6. **60-Second Rate-Limit Cooldown (`provider_cooldown_failover` / `provider_cooldown_hold`):** When a provider returns `0` output tokens or an `HTTP 429` quota error, it is placed in a 60-second cooldown (`providerCooldownUntil`), failing over to the healthy provider and blocking `clean_streak_step_down` from oscillating back into the throttled endpoint.

---

## 6. Two-Level Routing & Cache Economics

* **Level 1 (Intra-Session Turns):** `turn_start` evaluates `estimateSwitchEconomics()` before calling `pi.setModel()`. Non-forced switches are blocked when `cacheWarm` is `true` and the immediate cross-provider cold-cache reload penalty exceeds projected savings over `amortization_horizon_turns` (`4` turns).
* **Level 2 (`delegate_subtask`):** Spawns a fresh Pi subprocess with a concise written spec (`{ goal, files, constraints }`) and zero parent conversation history (`~1,200` initial prefix tokens on a cold cache). Multi-file sub-tasks (`>4` files) or sensitive paths route to `google/gemini-4-hydrogen`; small isolated tasks run on `groq/openai/gpt-oss-120b`.
* **Compaction Reset:** `pi.on("session_compact", ...)` marks the provider cache cold (`cache.markCold("compaction")`) so post-compaction turns accurately price cache re-population.

---

## 7. Harbor Benchmark Container Wiring

Because Harbor runs tasks in isolated containers without mounting `/workspace`, configure your Harbor agent setup script to copy the extension and policy artifacts into the task container before invoking Pi:

```bash
mkdir -p "${PI_CODING_AGENT_DIR:-$HOME/.pi/agent}/extensions"
cp -r /workspace/.pi/extensions/routed-harness "${PI_CODING_AGENT_DIR:-$HOME/.pi/agent}/extensions/"
cp /workspace/models.json "${PI_CODING_AGENT_DIR:-$HOME/.pi/agent}/models.json"
cp /workspace/policy.yaml ./policy.yaml
```

### Evaluation Configurations
* **Config A (Frontier Baseline):** `pi -a` with `/route off` and `pinned_fallback_model: "google/gemini-4-hydrogen"`.
* **Config B (Cheap Baseline):** `pi -a` with `/route off` and `pinned_fallback_model: "groq/openai/gpt-oss-120b"`.
* **Config C (Routed Policy):** `pi -a` with dynamic routing active (`policy.yaml` `v1.1.0`).

After each Harbor trial, collect `traces/decisions-*.jsonl` into the host trial artifact directory for aggregation into `RESULTS.md`.