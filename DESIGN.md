# DESIGN.md — Routed Harness Architecture & Platform Verification

`routed-harness` is a Pi coding-agent extension (`.pi/extensions/routed-harness/`) that routes LLM turns and isolated sub-tasks between a low-cost execution tier (`groq/openai/gpt-oss-120b`) and a frontier reasoning tier (`google/gemini-4-hydrogen`) under an auditable, deterministic policy (`policy.yaml` / `POLICY.md` `v1.1.0`).

---

## 1. System Architecture & Separation of Concerns

The extension decouples **advisory routing intelligence** from **deterministic policy enforcement**, **cache-aware switch economics**, and **structured telemetry**:

```text
  turn_start ──► SignalTracker.snapshot() ──► DecisionEngine.suggest() [Advisory]
                                                      │
                                                      ▼
  pi.setModel() ◄── estimateSwitchEconomics() ◄── enforcePolicy() [Authoritative]
       │
       ▼
  LLM Call ──► tool_result (SignalTracker) ──► turn_end (CacheTracker + TraceLogger)
```

- **Decision Engines (`.pi/extensions/routed-harness/engines/`):** Implement the shared `DecisionEngine` interface (`suggest(features: SessionFeatures): Promise<EngineSuggestion>`) and return an advisory `{ engine, model, tier, effort, confidence, reason }`:
  - `HeuristicEngine` (`engines/heuristic.ts`): Zero-LLM deterministic rule engine driven by `turnIndex`, `cacheWarm`, `consecutiveFailures`, `repeatedEditCount`, `turnsWithoutProgress`, `cleanStreak`, and `subtaskFileCount`.
  - `HostedEngine` (`engines/hosted.ts`): Sends a sanitized JSON summary of numeric session signals (never raw user prompts or code diffs) to a hosted classifier endpoint (`openai/gpt-oss-20b` via `https://api.groq.com/openai/v1/chat/completions`, `2,500 ms` timeout) and falls back cleanly to local deterministic rules on HTTP/timeout errors.
  - Engines are hot-swappable at runtime via `/route engine heuristic|hosted` or `ROUTED_ENGINE` without modifying `policy.yaml` or `policy.ts`.
- **Authoritative Policy Guardrails (`policy.yaml` + `policy.ts`):** `enforcePolicy()` executes _after_ the engine and treats engine suggestions strictly as non-binding advice:
  - **Allowlist validation:** Resolves only models declared in `policy.yaml` (`groq/openai/gpt-oss-120b` and `google/gemini-4-hydrogen`).
  - **Prompt-injection immunity:** Never inspects raw user prompt text, issue descriptions, or file contents; directory floors trigger exclusively on actual file paths observed in tool invocations (`touchedPaths`).
  - **Sensitive path floors:** Forces `tier >= frontier` (`google/gemini-4-hydrogen`) and `effort >= medium` whenever `touchedPaths` matches `^(payments|auth|security|billing)(/|$)` (`ruleFired: "sensitive_path_floor"`).
  - **Budget & latency bounds:** Enforces `cost_ceiling_usd_per_task` (`$1.50`, triggering `cost_ceiling_downgrade` to `cheap` at `low` effort) and `latency_target_ms` (`8,000 ms`; caps effort at `medium` when `latencyTargetMs < 5000`).
  - **Step-up, step-down & cooldown rules:** Forces escalation to `frontier` (`high` effort) on `consecutiveFailures >= 2`, `repeatedEditCount >= 2`, or `turnsWithoutProgress >= 3` (`runtime_signal_step_up`); permits step-down to `cheap` (`low` effort) when `cleanStreak >= 2` (`clean_streak_step_down`); and blocks downgrades or fails over across providers under a 60-second `HTTP 429` cooldown (`provider_cooldown_hold` / `provider_cooldown_failover`).

---

## 2. Two-Level Routing Topology

The harness routes work at two distinct granularities depending on whether shared conversational context is beneficial or wasteful:

| Routing Level                           | Mechanism                                                                            | Context Received                                                                                                                                                          | Cache Behavior                                                                                                      | Cost Profile                                                                                                                                      |
| :-------------------------------------- | :----------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | :------------------------------------------------------------------------------------------------------------------ | :------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Level 1: Intra-Session Turn Routing** | `turn_start` hook calling `pi.setModel()` and `pi.setThinkingLevel()`                | Full accumulated session history, system prompt, and prior tool outputs (`prefixTokens` grows monotonically until compaction)                                             | Reuses warm provider prefix cache while staying on the same provider; pays a cold reload across provider switches   | Amortizes prefix cost across multi-turn edits (`$0.17/1M` cached read on Groq; `$0.075/1M` cached read on Gemini)                                 |
| **Level 2: Isolated Sub-Task Routing**  | `delegate_subtask` tool (`subagent.ts`) spawning `pi -p --mode json --no-extensions` | **Written spec only:** `{ goal, files, constraints }` plus target files read inside the subprocess (`~900–1,200` initial prefix tokens; zero parent conversation history) | Starts with a guaranteed cold cache (`cacheWarm: false`), eliminating any cross-provider cache-invalidation penalty | Pays only for the compact spec and target files; routes to `frontier` when `subtaskFileCount > 4` or `touchedPaths` matches a sensitive directory |

---

## 3. Switch Economics & Cross-Provider Cache Dynamics

Before executing any model change in `turn_start`, `estimateSwitchEconomics()` (`economics.ts`) compares the next-turn cost of **staying** on the active model against **switching** to the policy-approved model over `amortization_horizon_turns` (`4` turns):

$$\text{Cost}_{\text{stay}} = \begin{cases} \frac{P}{10^6} \cdot c_{\text{cacheRead}} & \text{if } \text{cacheWarm} \land \Delta t < \text{TTL} \\ \frac{P}{10^6} \cdot c_{\text{cacheWrite}} & \text{otherwise} \end{cases}$$

$$\text{Cost}_{\text{switch}} = \frac{P}{10^6} \cdot c_{\text{target, cacheWrite}}$$

$$\Delta_{\text{immediate}} = \text{Cost}_{\text{switch}} - \text{Cost}_{\text{stay}}, \qquad \text{Savings}_{\text{horizon}} = 4 \cdot \frac{P}{10^6} \cdot \left(c_{\text{current, cacheRead}} - c_{\text{target, cacheRead}}\right)$$

- **Pinned Model Pool & Rate Sheet (`models.json` & `POLICY.md` `v1.1.0`):**
  - `groq/openai/gpt-oss-120b` (`cheap`): `$0.33` input, `$0.17` cache read, `$0.33` cache write, `$0.71` output per 1M tokens (`300s` cache TTL, `131,072` context window).
  - `google/gemini-4-hydrogen` (`frontier`): `$1.50` input, `$0.075` cache read, `$1.50` cache write, `$7.50` output per 1M tokens (`3,600s` cache TTL, `1,048,576` context window).
  - Frontier pricing exceeds cheap pricing by **4.55×** on uncached input (`$1.50` vs. `$0.33`) and **10.56×** on output (`$7.50` vs. `$0.71`), while Gemini's cached read rate (`$0.075/1M`) is **2.27× cheaper** than Groq's (`$0.17/1M`) once a long prefix is warmed.
- **Warm-Cache Payback Guard:** When `cacheWarm` is `true` and `forcedByGuardrail` is `false`, `estimateSwitchEconomics()` blocks speculative switches unless `projectedHorizonSavingsUsd > netImmediateDeltaUsd`. When `forcedByGuardrail` is `true` (e.g., `sensitive_path_floor` or `runtime_signal_step_up`), the switch executes immediately and records the exact immediate penalty (`netImmediateDeltaUsd`).
- **Empirical Provider Prefix Thresholds:** Live traces revealed distinct minimum prefix lengths for implicit caching across providers:
  - **Groq (`openai/gpt-oss-120b`):** Implicit caching activates at **`1,024` tokens** (`cachedRead: 1024, uncachedInput: 0` observed on Turn 0/1 in `decisions-2026-12-08T11-15-31-582Z-119.jsonl` and `141.jsonl`).
  - **Google (`gemini-4-hydrogen`):** Prefixes under `2,048` tokens (`1,235`–`1,819` tokens in `141.jsonl`) bill as uncached input (`cachedRead: 0`), while prefixes above threshold (`8,456`–`10,505` tokens in `157.jsonl` and `1,480`–`25,207` tokens in Harbor trials) achieve cached reads at `$0.075/1M`.
  - Accordingly, `CacheTracker.recordUsage()` sets `cacheWarm = true` only when the provider actually reports `cachedRead > 0 || cacheWrite > 0`, avoiding false warm-cache assumptions on short prefixes (`coldReason: "below_provider_cache_threshold"`).

---

## 4. Context Integrity & Compaction Handling

Switching providers mid-session introduces schema and KV-cache hazards handled explicitly across the extension:

1. **Thinking Blocks & Cross-Provider Wire Schemas:**
   - Pi strips prior models' internal reasoning/thinking blocks after a model switch so foreign reasoning signatures are never replayed to an incompatible provider backend.
   - Groq (`openai-completions`) and Google AI Studio (`google-generative-ai`) serialize assistant reasoning and tool-call envelopes differently; delegating serialization to Pi's core session adapter avoids malformed tool histories.
2. **Compaction as an Explicit Cache Reset:**
   - When Pi compacts conversation history, the prompt prefix changes hash and invalidates provider-side KV caches. The extension hooks `pi.on("session_compact", ...)` and calls `cache.markCold("compaction")` (capping `prefixTokens <= 6,000`), ensuring `estimateSwitchEconomics()` prices the next turn as a cold write (`cacheWarm: false`).
3. **Zero Prefix Mutation:**
   - `before_provider_request` is strictly read-only (`ROUTED_DEBUG=1` logging only); the extension never mutates system prompts or message arrays in main sessions, preserving byte-identical prefixes for provider KV caches.

---

## 5. Runtime Signals, Step-Up/Step-Down & Rate-Limit Cooldowns

`SignalTracker` (`signals.ts`) extracts four runtime signals from `tool_result` and `turn_end` events:

| Signal                     | Detection Logic                                                                                                                                    | Policy Action                                                                                                                     |
| :------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------- |
| **`consecutiveFailures`**  | Non-zero `exitCode`, `isError: true`, or `FAIL`/`FAILED`/`AssertionError`/`Traceback`/`Error:` in `tool_result`                                    | Steps up to `frontier` at `high` effort when `>= 2` (`runtime_signal_step_up`)                                                    |
| **`repeatedEditCount`**    | Repeated `edit`/`write` calls within the same ~30-line bucket (`Math.floor(lineNum / 30)`) of a file without an intervening passing `bash` command | Steps up to `frontier` at `high` effort when `>= 2` (`runtime_signal_step_up`)                                                    |
| **`turnsWithoutProgress`** | Turn completed with `output > 0` tokens but zero `write`, `edit`, or `bash` tool invocations (reasoning stall)                                     | Steps up to `frontier` at `high` effort when `>= 3` (`runtime_signal_step_up`)                                                    |
| **`cleanStreak`**          | Consecutive non-failing tool turns (`consecutiveFailures === 0`)                                                                                   | Steps down to `cheap` at `low` effort when `>= 2` (`clean_streak_step_down`), unless blocked by a path floor or provider cooldown |

### Separation of Rate-Limit Cooldowns from Reasoning Stalls

During free-tier evaluation, `HTTP 429` errors produced `turn_end` events with `output: 0` tokens. Counting empty error turns as `turnsWithoutProgress` would allow `clean_streak_step_down` to switch back onto a throttled provider after two clean turns on Gemini. `SignalTracker.observeTurnEnd()` therefore records a 60-second per-provider cooldown (`providerCooldownUntil`) whenever `output === 0`, `stopReason === "error"`, or `429`/`rate_limit`/`quota`/`resource_exhausted` appears in `errorMessage`, triggering `provider_cooldown_failover` and `provider_cooldown_hold` in `enforcePolicy()`.

---

## 6. Observability, Operator Controls & Offline Replay

- **Per-Turn JSONL Traces (`telemetry.ts`):** Every decision writes one atomic JSONL record to `traces/decisions-<runId>.jsonl` capturing `timestamp`, `runId`, `decisionIndex`, `level` (`"session"` | `"subtask"`), `features`, `suggestion`, `decision` (`ruleFired`, `forcedByGuardrail`), `economics` (`stayCostUsd`, `switchCostUsd`, `netImmediateDeltaUsd`, `projectedHorizonSavingsUsd`, `shouldSwitch`), `actualUsage`, and `taskOutcome`.
- **Interactive Slash Command (`/route`):** Supports `/route` (last 5 decisions), `/route engine heuristic|hosted`, `/route receipt`, and `/route off|on`.
- **End-of-Task Receipt (`agent_end`):** Emits a formatted cost receipt comparing actual routed spend and cache hit rate against the estimated cost of staying pinned to Config A's frontier model (explicitly labeled `[ESTIMATE]`).

---

## 7. Pinned Platform & Empirical Verification

### Pinned Platform Versions

- **Pi Coding Agent Package:** `@earendil-works/pi-coding-agent` (`0.84.1` pinned in `Dockerfile` and `docker-compose.yml`; `^1.8.0` in `package.json`).
- **Model Registry (`models.json`):** `groq` (`https://api.groq.com/openai/v1`, `openai-completions`, `openai/gpt-oss-120b`) and `google` (`https://generativelanguage.googleapis.com/v1beta`, `google-generative-ai`, `gemini-4-hydrogen`).
- **Harbor Benchmark Runner & Adapter:** `harbor==0.1.32` with `harbor_adapter:PiRoutedAgent` (`pi-routed`).

### Verification 1: Next-Call `pi.setModel()` Timing (`runId: 2026-12-08T11-20-39-996Z-141`)

To verify that `pi.setModel()` inside `turn_start` takes effect on the **immediately following LLM call** within the same agent loop:

- **Turn 0 (`decisionIndex: 0`):** Started on `groq/openai/gpt-oss-120b` (`medium` effort); `actualUsage` reported `cachedRead: 1024, uncachedInput: 0, output: 51`. Tool execution recorded `"auth"` in `touchedPaths`.
- **Turn 1 (`decisionIndex: 1`):** `enforcePolicy()` fired `sensitive_path_floor` (`forcedByGuardrail: true`) and called `pi.setModel(google/gemini-4-hydrogen)` inside `turn_start` (`stayCostUsd: $0.000183` vs. `switchCostUsd: $0.001613`, `netImmediateDeltaUsd: $0.001430`). Turn 1's `actualUsage` immediately reported `cachedRead: 0, uncachedInput: 1235, output: 23`, proving that `pi.setModel()` switches providers on the very next LLM call and resets provider cache warmth.

### Verification 2: Escalation, Warm-Cache Amortization & Floor Hold (`runId: 2026-12-08T11-42-37-576Z-157`)

A 9-turn local validation run confirmed end-to-end escalation, cache warm-up, and step-down protection:

- **Turns 0–4:** Started on `groq/openai/gpt-oss-120b` (`$0.000504` on Turn 0 for `1,422` uncached input + `49` output tokens); escalated on Turn 4 to `google/gemini-4-hydrogen` (`high` effort) on a cold cache (`netImmediateDeltaUsd: $0.001721`).
- **Turns 5–6:** Paid a single cold prefix load of `10,505` uncached input tokens (`$0.016005`) on Turn 5, then served `8,456` tokens from Gemini's prompt cache on Turn 6 (`$0.001444`—an **11.08×** per-turn input cost reduction).
- **Turns 7–8:** At `cleanStreak = 2`, `HeuristicEngine` suggested stepping down to `groq/openai/gpt-oss-120b` (`low`), and `enforcePolicy()` blocked the downgrade via `sensitive_path_floor` (`touchedPaths: ["auth"]`), keeping the session on Gemini's warm cache (`8,508` and `8,642` cached tokens at `$0.000833` and `$0.000791`).

### Harbor Container Integration Audit (`runs/A/`, `runs/B/`, `runs/Best/`)

In `harbor_adapter.py`, `PiRoutedAgent.setup()` uploads `.pi/extensions/routed-harness/`, `models.json`, and `policy.yaml` into `/root/.pi/agent/` inside each ephemeral SWE-rebench container. Across all 15 Harbor trials (`runs/A/`, `runs/B/`, `runs/Best/`), `agent/pi.txt` confirmed that Pi loaded `/root/.pi/agent/extensions/routed-harness/index.ts`, which exposed a method-name mismatch (`cache.getState()` / `cache.getSummary()` / `logger.finalizeOutcome()` in `index.ts` vs. `cache.state()` in `economics.ts` and `logger.finalizeTask()` in `telemetry.ts`; see `FAILURES.md` F1 and `KNOWN_GAPS.md` §8).
