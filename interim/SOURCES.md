# Engineering Sources & Failure Mechanism Grounding

This document grounds the **Meridian AI Gateway & Agent Mesh** world model (`interim/world/world.yaml`) and each planted failure mechanism in real-world LLM routing gateway architectures and Sim Hours component semantics.

---

## 1. World Architecture Grounding

- **Policy-Driven Tier Routing (`software/model-router@1.0.0`):**
  - Models a deterministic policy router sitting between autonomous agent task runners (`workload-runner`) and multi-tier LLM inference endpoints (`llm-gateway-provider`).
  - Separates routine low-complexity tasks (`default_tier: 1`, `groq/llama-3.3-70b-versatile` at `20` minor units/1M input tokens) from high-stakes paths (`floor_paths: ["review", "plan", "checkout", "ledger", "iam"]`) that require frontier reasoning (`floor_tier: 3`, `anthropic/claude-sonnet-4-6` at `300` minor units/1M input tokens).
- **FinOps Token & Cache Telemetry (`software/usage-meter@1.0.0`):**
  - Models real-time token metering across cached (`cached_price_bp: 1000`, 10% of base input rate), uncached input, and output (`output_price_multiple: 5`) usage streams (`llm-gateway-provider.usage_out` -> `cost-telemetry.usage_in`).
  - When a policy floor failure downgrades tier-3 traffic (`300` minor units/1M) to tier-1 traffic (`20` minor units/1M), unit spend drops by 15x while compliance gates fail—creating a measurable FinOps anomaly alongside router decision logs.

---

## 2. Mechanism & Decoy Grounding by Scenario

### Mechanism: `policy_field_renamed` on `software/model-router@1.0.0`
- **Real-World Engineering Pattern (Silent Schema Drift in Policy-as-Code):**
  - Configuration schemas for model gateways frequently evolve across config syncs or schema migrations (e.g., renaming `floor` to `min_tier`). When a router plugin performs a permissive lookup on the policy payload and falls back to `default_tier: 1` upon a missing key rather than failing closed, sensitive paths silently downgrade to economy models without throwing HTTP 5xx errors.
- **Simulation Driver & Repair:**
  - Planted via `faults[].mechanism: policy_field_renamed` on `edge-router` (`derive.floor` drops from `3` to `1`).
  - Repaired via `component.act` invoking `edge-router`'s declared action `set_plugin_field` (`params: {field: min_tier}`), restoring `derive.floor >= 3`.
- **Near-Miss Mechanism (`close` in `rubric.yaml`):**
  - `fallback_ignores_floor` on `edge-router` awards partial credit (`5000 bp`) when a solver correctly localizes the failure to `edge-router` floor enforcement but misattributes the cause to fallback behavior rather than policy field resolution.

### Decoy Grounding (Interview Defense)
1. **Scenario 1 (`router-checkout-downgrade`) — Decoy `ev-decoy-cache-flush`:**
   - *Why plausible:* At `09:50:00` (20 minutes before the alert), `llm-gateway-provider` logged a 3,600s prompt-cache TTL window expiration (`cold-write prefix`). Engineers frequently confuse cache cold-starts with routing downgrades.
   - *Why ruled out:* Cache TTL expiration only affects cached vs. uncached token pricing on `anthropic/claude-sonnet-4-6`; it never alters tier selection or routes requests to `groq/llama-3.3-70b-versatile`. `ev-router-obs` proves `edge-router` derived `floor = 1`.
2. **Scenario 2 (`router-iam-audit-bypass`) — Decoy `ev-decoy-pr-header`:**
   - *Why plausible:* At `14:14:02`, `workload-runner` logged PR #884 metadata containing `note='fast-track low-cost check'`, tempting an investigator to suspect prompt injection steering the model router.
   - *Why ruled out:* Deterministic policy routers evaluate structured path attributes (`iam`, `review`) against `floor_paths` and never parse PR comments or prompt bodies. `ev-router-obs` confirms the schema key mismatch on `edge-router`.
3. **Scenario 3 (`router-ledger-tier-drop`) — Decoy `ev-decoy-fast-429`:**
   - *Why plausible:* At `16:40:12`, `llm-gateway-provider` logged an `HTTP 429 rate_limit_exceeded` warning with a 60-second cooldown, tempting a solver to blame transient rate-limit fallback thrashing.
   - *Why ruled out:* The log's second line (`16:41:12 INFO Cooldown cleared; HTTP 200 OK`) proves the cooldown expired 24 minutes before the `17:05` incident, and `HTTP 429` on economy models would escalate traffic upward rather than pinning tier-3 paths to tier 1.
