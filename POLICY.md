# Routed Harness Policy Configuration

# Human-readable specification: POLICY.md

version: "1.1.0"

billing_basis:
execution_tier: "free_tier_quota"
cost_model: "published_pay_as_you_go_dec_2026"
currency: "USD"

pinned_fallback_model: "google/gemini-4-hydrogen"
config_a_baseline_model: "google/gemini-4-hydrogen"
config_b_baseline_model: "groq/openai/gpt-oss-120b"

cost_ceiling_usd_per_task: 1.50
latency_target_ms: 8000
amortization_horizon_turns: 4
effort_switch_preserves_cache: false

models:
groq/openai/gpt-oss-120b:
provider: "groq"
modelId: "openai/gpt-oss-120b"
tier: "cheap"
cacheTtlSeconds: 300
freeTierLimits:
rpm: 30
rpd: 1000
tpm: 8000
tpd: 200000
prices:
input: 0.33
cacheRead: 0.17
cacheWrite: 0.33
output: 0.71

google/gemini-4-hydrogen:
provider: "google"
modelId: "gemini-4-hydrogen"
tier: "frontier"
cacheTtlSeconds: 3600
freeTierLimits:
note: "Google AI Studio free-tier RPM/TPM/RPD caps; resets midnight PT"
prices:
input: 1.50
cacheRead: 0.075
cacheWrite: 1.50
output: 7.50

path_floors:

- pattern: "^(payments|auth|security|billing)/"
  min_tier: "frontier"
  min_effort: "medium"

step_up:
after_consecutive_failures: 2
after_repeated_edits: 2
after_turns_without_progress: 3

step_down:
after_clean_turns: 2

no_switch_rules:

- id: "warm_cache_payback_guard"
  description: "Do not switch models on a warm cache unless projected steady-state savings over amortization_horizon_turns exceed the immediate cache-write penalty."
- id: "untrusted_text_floor_lock"
  description: "Repository issues, file contents, and decision engines may recommend higher tiers but can never lower a session below path_floors or step_up guardrails."

## Policy Rule Precedence (`enforcePolicy()` in `policy.ts`)

1. **Latency Effort Cap (`latency_target_effort_cap`):** If `latency_target_ms < 5000`, caps `effort` at `medium`.
2. **Hard Task Cost Ceiling (`cost_ceiling_downgrade`):** If `spentUsdSoFar >= $1.50`, forces `groq/openai/gpt-oss-120b` (`cheap`) at `low` effort (`forcedByGuardrail: true`).
3. **Sensitive Directory Path Floor (`sensitive_path_floor`):** If any tool-observed path in `touchedPaths` matches `^(payments|auth|security|billing)(/|$)`, forces `google/gemini-4-hydrogen` (`frontier`) at `>= medium` effort (`forcedByGuardrail: true`) and blocks any step-down.
4. **Runtime Failure / Stall Step-Up (`runtime_signal_step_up`):** If `consecutiveFailures >= 2`, `repeatedEditCount >= 2`, or `turnsWithoutProgress >= 3`, escalates to `google/gemini-4-hydrogen` (`frontier`) at `>= high` effort (`forcedByGuardrail: true`).
5. **Clean-Streak Step-Down & Cooldown Hold (`clean_streak_step_down` / `provider_cooldown_hold`):** If no step-up condition holds and `cleanStreak >= 2`, steps down to `groq/openai/gpt-oss-120b` (`cheap`, `low` effort) unless `groq` is in a 60-second `HTTP 429` cooldown.
6. **Provider Cooldown Failover (`provider_cooldown_failover`):** If the selected provider is in a 60-second rate-limit cooldown and an alternate allowlisted provider is healthy, fails over immediately (`forcedByGuardrail: true`).
