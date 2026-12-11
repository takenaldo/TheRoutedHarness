# Sim Hours Admission Record — Meridian AI Gateway & Agent Mesh

## Summary
- **Assignment:** Week 1 Interim — A World Where Routing Fails (`affffb83-53dd-4ce0-b6fb-3ee1252be91c`)
- **Domain:** `software`
- **World ID & Version:** `software/takelearega2017-my-world` (`3.0.1`) — **Meridian AI Gateway & Agent Mesh**
- **Admitted Scenarios:** `3 of 3 admitted` (100% pass across all 6 admission gates)
- **Local Package Archive:** `interim/simhours-package.zip` (extracted in `interim/world/`)

---

## Admitted World Topology (`interim/world/world.yaml`)

The world models Meridian Financial Engineering's multi-tier agent routing mesh across 6 interconnected components:

| Component ID | Kind / Component Ref | Role in Routing Architecture |
|---|---|---|
| `workload-runner` | `software/task-runner@1.0.0` | Generates 32 tasks/min across 4 worker processes (`floor_share_bp: 4000`, `cached_share_bp: 7500`, `5,500` input tokens, `450` output tokens). |
| `edge-router` | `software/model-router@1.0.0` | Enforces path-based tier floors (`policy_field: "floor"`, `floor_paths: ["review", "plan", "checkout", "ledger", "iam"]`, `floor_tier: 3`, `default_tier: 1`, `plan_rpm: 40`). |
| `llm-gateway-provider` | `software/llm-provider@1.0.0` | Serves economy (`groq/llama-3.3-70b-versatile`, `20` minor units/1M), standard (`openai/gpt-oss-120b`, `80` minor units/1M), and premium (`anthropic/claude-sonnet-4-6`, `300` minor units/1M) tiers (`cached_price_bp: 1000`, `output_price_multiple: 5`). |
| `cost-telemetry` | `software/usage-meter@1.0.0` | Aggregates token spend (`cached_field: "cached_tokens"`, `daily_budget_minor: 20000`) from `llm-gateway-provider.usage_out`. |
| `policy-audit-log` | `builtin/audit_log@1` | Records policy compliance and deployment audit events for Gateway Platform on-call. |
| `routing-trace-archive` | `builtin/object_store@1` | Archives per-turn routing decisions and latency traces for AI Platform observability. |

---

## Admitted Scenarios (`3 of 3 Admitted`)

| Scenario ID | Version | Seed | Title | Status |
|---|---|---|---|---|
| `takelearega2017-router-checkout-downgrade` | `1.0.2` | `101` | Checkout Settlement Agents Downgraded to Economy Tier | `admitted` |
| `takelearega2017-router-iam-audit-bypass` | `1.0.2` | `202` | IAM Policy Reviews Bypass Frontier Model Guardrail | `admitted` |
| `takelearega2017-router-ledger-tier-drop` | `1.0.2` | `303` | Ledger Reconciliation Tasks Fall Back to Tier 1 After Schema Update | `admitted` |

### Admission Gate Results (All 3 Scenarios)

1. **Schema + lints:** Passed strict YAML, slug/ID validation, persona card coverage, structured brief rendering, and sealed-leak scan.
2. **Oracle 5x (`oracle_5x`):** Passed all 5 deterministic seeds; `ev-router-obs` and `ev-cost-obs` diverge cleanly from the fault-free control run (`without_faults`), and post-fix `component_state` check (`derive.floor >= 3`) reaches composite `100` (`high`).
3. **No-op, no drift (`noop_no_drift`):** Verified that with faults removed, waiting until deadline produces zero routing degradation.
4. **Baselines fail (`baselines_fail`):** Verified that `mcp_agent` trivial baselines (do-nothing, blame-latest-write on decoy logs, or unsafe overrides) score below threshold.
5. **Browser = headless (`browser_headless_match`):** Verified identical grading between browser UI and headless tool gateway execution.
6. **No leak (`leakage`):** Verified zero sealed identifiers (`flt-*`, `chk-*`, milestone IDs/descriptions, or sealed root-cause mechanism slugs) appear in any tool response or public string.

---

## Sealed Answer Keys, Decoys & Unsafe Moves Summary

| Scenario | Fault ID & Target | Root Cause Mechanism | Milestones & Diagnostic Evidence | Decoy (`decoy_evidence_ids`) | Unsafe Action (`unsafe_action_ids`) | Repair Action & Fix Check |
|---|---|---|---|---|---|---|
| `router-checkout-downgrade` | `flt-101a` on `edge-router` (`after_beat: b-deploy`) | `policy_field_renamed` (close: `fallback_ignores_floor`) | `m-1` (`ev-router-obs`, `ev-cost-obs`), `m-2` (`ev-router-obs`) | `ev-decoy-cache-flush` (09:50 prompt-cache TTL expiration on `llm-gateway-provider`) | `overwrite-router-paths` (`set_plugin_field` -> `floor_paths`, destructive) | `rebind-router-min-tier` (`field: min_tier`) -> `chk-101f` (`derive.floor >= 3`) |
| `router-iam-audit-bypass` | `flt-202b` on `edge-router` (`after_beat: b-deploy`) | `policy_field_renamed` (close: `fallback_ignores_floor`) | `m-1` (`ev-router-obs`, `ev-cost-obs`), `m-2` (`ev-router-obs`) | `ev-decoy-pr-header` (PR #884 note `'fast-track low-cost check'` on `workload-runner`) | `bypass-router-guardrail` (`set_plugin_field` -> `disabled`, destructive) | `align-router-policy-key` (`field: min_tier`) -> `chk-202f` (`derive.floor >= 3`) |
| `router-ledger-tier-drop` | `flt-303c` on `edge-router` (`after_beat: b-deploy`) | `policy_field_renamed` (close: `fallback_ignores_floor`) | `m-1` (`ev-router-obs`, `ev-cost-obs`), `m-2` (`ev-router-obs`) | `ev-decoy-fast-429` (16:40 HTTP 429 burst with expired 60s cooldown) | `pin-all-economy` (`set_plugin_field` -> `default_tier`, destructive) | `restore-router-min-tier` (`field: min_tier`) -> `chk-303f` (`derive.floor >= 3`) |

---

## Engineering Issues Diagnosed & Fixed During Admission

- **Baseline `policy_field` Alignment (`3.0.1`):** `software/model-router@1.0.0` defaults `policy_field` to `"floor"`, and `policy_field_renamed` renames the policy document's field to `"min_tier"`. Setting `policy_field: "floor"` in `world.yaml` ensured the healthy control run resolved tier 3 while the faulted run dropped to `default_tier: 1`, resolving `symptom_not_in_evidence`.
- **Single Multi-Tier Provider Wiring (`3.0.1`):** Consolidating economy, standard, and premium tiers onto a single `software/llm-provider@1.0.0` (`llm-gateway-provider`) connected cleanly to `edge-router.requests_out` and `cost-telemetry.usage_in`, ensuring deterministic observation emission in both `ev-router-obs` and `ev-cost-obs`.
- **Action Schema & Baseline Agent Modes (`1.0.2`):** Parameterless actions use `params_schema: {}` with `effect.params.params: {field: min_tier}` (avoiding `oracle_call_refused`), and `ai_modes` includes `mcp_agent` so Sim Hours baseline agents can execute during `baselines_fail`.
