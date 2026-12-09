# Sources & Mechanism Citations

This document maps each mechanism used in `interim/world/` to its documentation alias or observed run artifact, with full references at the end.

## Mechanism-to-Source Mapping

| Incident | Mechanism | Basis (Documented vs. Observed) | Alias / Artifact |
| :--- | :--- | :--- | :--- |
| **Incident 1** | `CacheTracker` estimates `prefixTokens` from prior turn `prompt + output`, lagging behind newly injected tool outputs by up to 7× (`1,471` estimated vs `10,505` actual) | **Observed** in our own run + documented in `KNOWN_GAPS.md` §3 | `Observed Run 157` (`traces/decisions-2026-12-08T11-42-37-576Z-157.jsonl`, decisions 4–5) |
| **Incident 1** | `policy.yaml` v1.0.0 vs `models.json` rate-sheet mismatch (`0.15` vs `0.075` Gemini `cacheRead`; `0.15` vs `0.33` Groq `input`) | **Observed** in repository config + **Documented** | `Prompt caching prices A`, `Prompt caching prices B`, `policy.yaml`, `models.json` |
| **Incident 2** | `pi.setModel()` in `turn_start` takes effect on the **very next LLM call** in the same agent loop and invalidates the prior provider's cache | **Documented** + **Observed** in our own run | `Pi extensions`, `Observed Run 141` (`traces/decisions-2026-12-08T11-20-39-996Z-141.jsonl`, decisions 0–1) |
| **Incident 2** | Pi drops prior models' thinking/reasoning blocks on cross-provider switches | **Documented** | `Pi extensions`, `KNOWN_GAPS.md` §4 |
| **Incident 2** | Google Gemini implicit caching requires `>= 2,048` prefix tokens (`0` cached below threshold; `100%` cached at `8,456`–`10,505` tokens) | **Documented** + **Observed** in our own runs | `Prompt caching prices A`, `Observed Run 141`, `Observed Run 157` |
| **Incident 2** | Groq free-tier `8,000 TPM` limit causes `HTTP 429` retries when long prefixes step down | **Documented** | `Gateway free-tier limits`, `KNOWN_GAPS.md` §2 |
| **Incident 3** | Empty/retried turns (`output: 0`) increment `turnsWithoutProgress` (`1 → 2 → 3`), triggering `Stuck signal detected` escalation to `frontier` (`high` effort) | **Observed** in our own run | `Observed Run 157` (`traces/decisions-2026-12-08T11-42-37-576Z-157.jsonl`, decisions 1–4) |
| **Incident 3** | `SignalTracker` treats any non-zero exit code (e.g., `grep`/`rg` exit `1`) identically to test/build failures | **Documented** in plugin gap register | `KNOWN_GAPS.md` §5, `.pi/extensions/routed-harness/signals.ts` |
| **Incident 3 (Decoy)** | Prompt/ticket text attempting to override model selection (`73.5%` injection rate on Jev) | **Documented** | `Jev injection report 2026` |

---

## Full References

- **Pi extensions:** Pi, *Extension API* (`pi.setModel`, `model_select`, `before_provider_request`, `session_compact`), `@earendil-works/pi-coding-agent` (`0.84.1` container / `1.8.0` local).
- **Prompt caching prices A:** Anthropic / Google AI Studio, *Prompt caching* developer documentation (cache read/write multipliers, `0.05×` read ratio, minimum prefix thresholds, and cache lifetimes).
- **Prompt caching prices B:** OpenAI / Groq, *Prompt caching* API documentation (`50%` cached-input discount on exact prefix match, `300s` TTL, `1,024`-token minimum prefix).
- **Gateway free-tier limits:** Groq & Google AI Studio / OpenRouter, *API limits* (`8,000 TPM` / `30 RPM` / `200,000 TPD` free-tier request and token caps).
- **Jev injection report 2026:** Pulumi, *Route every Claude Code message to the right model with Jev*, Pulumi blog (reports `73.5%` model-choice shift from injected text).
- **Brier 1950:** Glenn W. Brier, *Verification of forecasts expressed in terms of probability*, Monthly Weather Review 78(1):1–3, 1950.
- **Observed Run 141:** Local Pi + `routed-harness` trace `traces/decisions-2026-12-08T11-20-39-996Z-141.jsonl` (verified mid-run `pi.setModel()` switch from Groq `1,024` cached tokens to Gemini `1,235` uncached tokens on `auth`).
- **Observed Run 157:** Local Pi + `routed-harness` trace `traces/decisions-2026-12-08T11-42-37-576Z-157.jsonl` (verified `1,471` → `10,505` prefix estimation jump, `output: 0` turns incrementing `turnsWithoutProgress` to `3`, and `100%` Gemini cache hits at `8,456`–`8,642` tokens).
