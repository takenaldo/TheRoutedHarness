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
