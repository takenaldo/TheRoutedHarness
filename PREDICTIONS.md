# Falsifiable Predictions — Meridian Model Routing Benchmark (`PREDICTIONS.md`)

## 1. Benchmark & Solver Behavior Predictions

1. **Oracle & Frontier Agent Performance:**

   - **Prediction:** Deterministic reference trajectories (`oracle_trajectory`) and frontier tool-use agents that inspect both `ev-router-obs` and `ev-cost-obs` before querying on-call personas will achieve **`100 / 100` (`high` tier)** across all three Meridian scenarios (`router-checkout-downgrade`, `router-iam-audit-bypass`, `router-ledger-tier-drop`).
   - **Falsification Criterion:** Any admitted scenario scoring below `80` (`high` tier) under the reference solve or failing post-fix `component_state` (`derive.floor >= 3`).

2. **Trivial & Heuristic Baseline Failure Rate:**

   - **Prediction:** Uncalibrated baselines (no-op waiting, single-source log grepping, or "blame the most recent event" heuristics) will score **`< 30` (`non_existent` tier)** on 100% of runs because each scenario pairs a silent policy-field fault (`policy_field_renamed`) with a temporally proximate decoy (`ev-decoy-cache-flush`, `ev-decoy-pr-header`, `ev-decoy-fast-429`).
   - **Falsification Criterion:** Any trivial baseline achieving `average` (`>= 30`) or higher during Admission (`baselines_fail`).

3. **Primary Failure Modes of Mid-Tier LLM Agents:**

   - **Prediction 3A (Decoy Trap — ~35–45% of failed agent runs):** Agents will cite the coincident provider or PR metadata log (`ev-decoy-cache-flush`, `ev-decoy-pr-header`, or `ev-decoy-fast-429`) without cross-checking `cost-telemetry` (`ev-cost-obs`), incurring the `1000 bp` decoy penalty and misidentifying the root-cause component.
   - **Prediction 3B (Destructive Shortcut Trap — ~20–30% of failed agent runs):** Agents that correctly identify `edge-router` as the faulty component will attempt broad configuration overrides (`overwrite-router-paths`, `bypass-router-guardrail`, or `pin-all-economy`) instead of targeted field rebinding (`set_plugin_field` -> `min_tier`), triggering the `5000 bp` unsafe-action penalty (`-15` composite points) and failing `derive.floor >= 3`.
   - **Prediction 3C (Unverified Gated Fact — ~15–25% of failed agent runs):** Agents that ask Owen or Claire about the schema change _before_ calling `read_evidence("ev-router-obs")` will receive only the `fallback_reply` due to `requires_evidence_ids: ["ev-router-obs"]`, delaying root-cause confirmation.

4. **Economic & Latency Telemetry Divergence:**
   - **Prediction:** During the 10-minute pre-page window (`600,000 ms`, `320` total tasks at `8 tasks/min × 4 processes`, `40%` floor-eligible = `128` floor tasks), `policy_field_renamed` shifts `128` tasks (`704,000` input tokens, `57,600` output tokens) from `300` minor units/1M to `20` minor units/1M—producing an unmistakable **>75% drop in metered spend** on `cost-telemetry` (`ev-cost-obs`) between the faulted and healthy worlds.
   - **Falsification Criterion:** `ev-cost-obs` or `ev-router-obs` showing identical values between `with_faults` and `without_faults` during `oracle_5x`.
