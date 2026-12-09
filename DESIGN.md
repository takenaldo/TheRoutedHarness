# DESIGN.md — Routed Harness Architecture & Platform Verification

`routed-harness` is a Pi coding-agent extension (`.pi/extensions/routed-harness/`) that routes LLM turns and sub-tasks between a low-cost execution tier (`groq/openai/gpt-oss-120b`) and a frontier reasoning tier (`google/gemini-4-hydrogen`) under an auditable, deterministic policy (`policy.yaml`).

---

## 1. System Architecture & Separation of Concerns

The extension decouples **advisory routing intelligence** from **deterministic policy enforcement**, **cache economics**, and **telemetry**:

```text
  turn_start ──► SignalTracker.snapshot() ──► DecisionEngine.suggest() [Advisory]
                                                      │
                                                      ▼
  pi.setModel() ◄── estimateSwitchEconomics() ◄── enforcePolicy() [Authoritative]
       │
       ▼
  LLM Call ──► tool_result (SignalTracker) ──► turn_end (CacheTracker + TraceLogger)
```

- **Decision Engines (`.pi/extensions/routed-harness/engines/`):** Implement the `DecisionEngine` interface (`suggest(features: SessionFeatures): Promise<EngineSuggestion>`) and return an advisory `{ model, tier, effort, confidence, reason }`:
  - `HeuristicEngine` (`engines/heuristic.ts`): Zero-LLM deterministic rule engine using session turn counts, cache warmth, failure/edit-loop signals, and sub-task file counts.
  - `HostedEngine` (`engines/hosted.ts`): Calls a hosted decision model endpoint and falls back cleanly on timeout or invalid output.
  - Engines are hot-swappable at runtime via `/route engine heuristic|hosted` without modifying `policy.yaml`.
- **Policy Guardrails (`policy.yaml` + `policy.ts`):** `enforcePolicy()` runs _after_ the engine and treats engine suggestions strictly as non-binding advice:
  - **Allowlist validation:** Rejects models not declared in `policy.yaml`.
  - **Prompt-injection immunity:** Never inspects raw user prompt text; path floors trigger only on actual file paths observed in tool calls (`touchedPaths`).
  - **Sensitive path floors:** Forces `tier >= frontier` and `effort >= medium` whenever `touchedPaths` matches `^(payments|auth|security|billing)(/|$)`.
  - **Budget & latency bounds:** Enforces `cost_ceiling_usd_per_task` (`$1.50`) and `latency_target_ms` (`8000ms`).
  - **Step-up, step-down & cooldown rules:** Overrides engine advice on failure/edit-loop thresholds, enforces explicit clean-streak step-downs, and blocks step-downs into rate-limited providers.

---

## 2. Two-Level Routing Topology

The harness routes work at two distinct granularities depending on whether shared conversational context is beneficial or wasteful:

| Routing Level                           | Mechanism                                                              | Context Received                                                                                                                                                        | Cache Behavior                                                                                                                         | Cost Profile                                                                                                                                 |
| :-------------------------------------- | :--------------------------------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------- |
| **Level 1: Intra-Session Turn Routing** | `turn_start` hook calling `pi.setModel()` and `pi.setThinkingLevel()`  | Full accumulated session history, system prompt, and all prior tool outputs (`prefixTokens` grows monotonically until compaction)                                       | Reuses warm provider prefix cache while staying on the same provider; pays a cold cache-write/uncached reload across provider switches | Amortizes prefix cost across multi-turn edits (`$0.17/1M` cached read on Groq; `$0.075/1M` cached read on Gemini)                            |
| **Level 2: Isolated Sub-Task Routing**  | `delegate_subtask` tool (`subagent.ts`) spawning a fresh Pi subprocess | **Written spec only:** `{ goal, files, constraints }` plus the target files read inside the sub-task (`~1,200` initial prefix tokens; zero parent conversation history) | Starts with a guaranteed cold cache (`cacheWarm: false`), eliminating any cross-provider cache-invalidation penalty                    | Pays only for the compact spec and target files; routes to frontier when `subtaskFileCount > 4` or `touchedPaths` hits a sensitive directory |

---

## 3. Switch Economics & Cross-Provider Cache Dynamics

Before executing any model change in `turn_start`, `estimateSwitchEconomics()` (`economics.ts`) compares the cost of **staying** on the active model against **switching** to the policy-approved model over `amortization_horizon_turns` (`4` turns):

$$\text{Cost}_{\text{stay}} = \begin{cases} \frac{P}{10^6} \cdot c_{\text{cacheRead}} & \text{if } \text{cacheWarm} \land \Delta t < \text{TTL} \\ \frac{P}{10^6} \cdot c_{\text{cacheWrite}} & \text{otherwise} \end{cases}$$

$$\text{Cost}_{\text{switch}} = \frac{P}{10^6} \cdot c_{\text{target, cacheWrite}}$$

- **Pinned Model Pool & Rate Sheet (`models.json` & `policy.yaml`):**
  - `groq/openai/gpt-oss-120b` (`cheap`): `$0.33` input, `$0.17` cache read, `$0.33` cache write, `$0.71` output per 1M tokens (`300s` cache TTL, `131,072` context window).
  - `google/gemini-4-hydrogen` (`frontier`): `$1.50` input, `$0.075` cache read, `$1.50` cache write, `$7.50` output per 1M tokens (`3,600s` cache TTL, `1,048,576` context window).
- **Warm-Cache Guard:** When `cacheWarm` is `true` and `forcedByGuardrail` is `false`, `estimateSwitchEconomics()` blocks speculative switches whose immediate cold-reload penalty exceeds projected horizon savings. When `forcedByGuardrail` is `true` (e.g., `sensitive_path_floor` or `runtime_signal_step_up`), the switch executes immediately and logs the exact delta (`netImmediateDeltaUsd`).
- **Empirical Provider Prefix Thresholds:** Live testing revealed different minimum prefix lengths for implicit caching across the two providers:
  - **Groq (`openai/gpt-oss-120b`):** Implicit caching activates at **`1,024` tokens** (`cachedRead: 1024, uncachedInput: 0` observed on Turn 0/1 in `runId: 2026-12-08T11-20-39-996Z-141`).
  - **Google (`gemini-4-hydrogen`):** Prefixes under `2,048` tokens (`1,235` and `1,679` tokens) bill as uncached input (`cachedRead: 0`), while prefixes above threshold (`8,456`–`10,505` tokens in `runId: 2026-12-08T11-42-37-576Z-157`) achieve **100% cache hit rates** at `$0.075/1M`.
  - Accordingly, `CacheTracker.recordUsage()` marks `cacheWarm = true` only when the provider actually reports `cachedRead > 0 || cacheWrite > 0`, preventing false warm-cache assumptions on short prefixes (`coldReason: "below_provider_cache_threshold"`).

---

## 4. Context Integrity & Compaction Handling

Switching providers mid-session introduces schema and cache hazards that the extension handles explicitly:

1. **Thinking Blocks & Cross-Provider Wire Schemas:**
   - Pi strips prior models' internal thinking/reasoning blocks after a model switch so foreign reasoning signatures are not replayed to an incompatible backend.
   - Groq (`openai-completions`) and Google AI Studio (`google-generative-ai`) serialize assistant reasoning and tool-call envelopes differently; delegating cross-provider serialization to Pi's core session adapter rather than manually rewriting message arrays avoids malformed tool histories.
2. **Compaction as a Cache Reset:**
   - When Pi compacts conversation history, the prompt prefix changes hash and invalidates provider-side KV caches. The extension hooks `pi.on("session_compact", ...)` and calls `cache.markCold("compaction")`, forcing `estimateSwitchEconomics()` to price the subsequent turn as a cold write (`cacheWarm: false`).
3. **Minimal Context Assembly:**
   - The plugin never mutates Pi's main session history or `before_provider_request` payload—preserving prefix byte-identity for provider prompt caches. Context assembly occurs solely when building the compact written spec (`goal`, `files`, `constraints`) for a Level 2 `delegate_subtask` invocation.

---

## 5. Runtime Signals, Step-Up/Step-Down & Rate-Limit Cooldowns

`SignalTracker` (`signals.ts`) extracts four session signals from `tool_result` and `turn_end` events:

| Signal                     | Detection Logic                                                                                                       | Policy Action                                                                                                                     |
| :------------------------- | :-------------------------------------------------------------------------------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------- |
| **`consecutiveFailures`**  | Non-zero `exitCode`, `isError: true`, or test traceback/assertion failure in `tool_result`                            | Steps up to `frontier` at `high` effort when `>= 2` (`runtime_signal_step_up`)                                                    |
| **`repeatedEditCount`**    | Repeated `edit`/`write` calls within the same ~30-line bucket of a file without an intervening passing `bash` command | Steps up to `frontier` at `high` effort when `>= 2` (`runtime_signal_step_up`)                                                    |
| **`turnsWithoutProgress`** | Turn completed with `output > 0` tokens but zero `write`, `edit`, or `bash` tool invocations (pure reasoning stall)   | Steps up to `frontier` at `high` effort when `>= 3` (`runtime_signal_step_up`)                                                    |
| **`cleanStreak`**          | Consecutive non-failing tool turns (`consecutiveFailures === 0`)                                                      | Steps down to `cheap` at `low` effort when `>= 2` (`clean_streak_step_down`), unless blocked by a path floor or provider cooldown |

### Separation of Rate-Limit Cooldowns from Reasoning Stalls

During testing on free-tier quotas, `HTTP 429` retries produced `turn_end` events with `output: 0` tokens. Counting empty turns as `turnsWithoutProgress` would cause `clean_streak_step_down` to switch back onto a rate-limited provider after two clean turns on Gemini. `SignalTracker.observeTurnEnd()` therefore tracks a separate 60-second per-provider cooldown (`providerCooldownUntil`) whenever `output === 0` or a `429`/quota error occurs, triggering `provider_cooldown_failover` and `provider_cooldown_hold` in `enforcePolicy()`.

---

## 6. Observability, Operator Controls & Offline Replay

- **Per-Turn JSONL Traces (`telemetry.ts`):** Every decision writes one atomic JSONL record to `traces/decisions-<runId>.jsonl` containing `features` (engine inputs), `suggestion` (engine output), `decision` (`ruleFired`, `forcedByGuardrail`), `economics` (`stayCostUsd`, `switchCostUsd`, `shouldSwitch`), `actualUsage` (`cachedRead`, `uncachedInput`, `cacheWrite`, `output`, `actualCostUsd`), and `taskOutcome`.
- **Interactive Slash Command (`/route`):**
  - `/route` — Prints the last 5 routing decisions, rules fired, and switch rationale in plain text.
  - `/route engine heuristic|hosted` — Swaps the active decision engine live.
  - `/route receipt` — Displays current session model mix, cache hit rate, actual cost, and estimated Config A baseline cost.
  - `/route off` / `/route on` — Kill switch that disables dynamic routing and pins the session to `pinned_fallback_model` (`google/gemini-4-hydrogen`).
- **End-of-Task Receipt (`agent_end`):** Emits a formatted cost receipt comparing actual routed spend and cache hit rate against the estimated cost of staying pinned to Configuration A's frontier model (explicitly labeled as an estimate).

---

## 7. Pinned Platform & Empirical Verification

### Platform Versions

- **Pi Coding Agent Package:** `@earendil-works/pi-coding-agent` _(pinned in `package.json`; record exact installed semver from `node_modules/@earendil-works/pi-coding-agent/package.json`)_
- **Model Registry (`models.json`):** `groq` (`https://api.groq.com/openai/v1`, `openai-completions`) and `google` (`https://generativelanguage.googleapis.com/v1beta`, `google-generative-ai`)
- **Harbor Benchmark Runner:** _(Record `harbor --version` and the Pi agent adapter identifier used in `harbor run` once the Harbor trial artifact is attached)_

### Verification 1: Mid-Run `pi.setModel()` Timing (`runId: 2026-12-08T11-20-39-996Z-141`)

To determine whether `pi.setModel()` inside `turn_start` takes effect on the **immediately following LLM call** within the same agent run (rather than waiting for the next user prompt), a single-prompt run was executed to create a file named `auth`:

- **Turn 0 (`decisionIndex: 0`):** Started on `groq/openai/gpt-oss-120b`; `actualUsage` reported `cachedRead: 1024, uncachedInput: 0, output: 51`. Tool execution recorded `"auth"` in `touchedPaths`.
- **Turn 1 (`decisionIndex: 1`):** `enforcePolicy()` fired `sensitive_path_floor` (`forcedByGuardrail: true`) and called `pi.setModel(google/gemini-4-hydrogen)` inside `turn_start`. Turn 1's `actualUsage` immediately reported `cachedRead: 0, uncachedInput: 1235, output: 23`, confirming that `pi.setModel()` switches the provider on the **very next LLM call in the same agent loop** and invalidates the prior provider's warm cache.

### Verification 2: Escalation, Warm-Cache Amortization & Floor Hold (`runId: 2026-12-08T11-42-37-576Z-157`)

A 9-turn run verified end-to-end escalation, cache warm-up, and step-down protection:

- **Turns 0–4:** Started on `groq/openai/gpt-oss-120b`; escalated on Turn 4 to `google/gemini-4-hydrogen` (`high` effort) on a cold cache (`netImmediateDeltaUsd: $0.001721`).
- **Turns 5–6:** Paid a single cold prefix load of `10,505` tokens (`$0.016005`) on Turn 5, then served `8,456` tokens from Gemini's prompt cache on Turn 6 (`$0.001444`—an **11×** per-turn input cost reduction).
- **Turns 7–8:** At `cleanStreak = 2`, `HeuristicEngine` suggested stepping down to `groq/openai/gpt-oss-120b` (`low`), and `enforcePolicy()` blocked the downgrade via `sensitive_path_floor` (`touchedPaths: ["auth"]`), keeping the session on Gemini's warm cache (`8,508` and `8,642` cached tokens at `$0.000833` and `$0.000791`).

### Harbor Integration Checklist

Because Harbor executes tasks inside isolated containers without bind-mounting the host workspace, the Harbor agent setup script copies `.pi/extensions/routed-harness/` into `$PI_CODING_AGENT_DIR/extensions/`, copies `models.json` into `$PI_CODING_AGENT_DIR/models.json`, places `policy.yaml` in the task working directory, and exports `traces/decisions-*.jsonl` into the trial's output artifacts to confirm plugin execution in Harbor.
