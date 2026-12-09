# Incident 2: Cross-Provider Switch Drops Thinking Blocks, Invalidates Cache, and Hits Groq 429s

- **Category:** Caused by Pi and Model Providers (`Pi extensions`, `Prompt caching prices A` & `B`, `Gateway free-tier limits`)
- **Mechanism:** When `routed-harness` switches providers mid-session via `pi.setModel()` in `turn_start`, Pi immediately routes the very next LLM call to the new provider, **strips all prior thinking/reasoning blocks** so foreign signatures are not replayed, and **invalidates the previous provider's warm prefix cache**. If the prefix is `< 2,048` tokens on Google Gemini, Gemini bills it as 100% uncached input (`cachedRead: 0`); if the session later steps down to Groq with a prefix `> 8,000` tokens, Groq's `8,000 TPM` free-tier cap rejects the request with `HTTP 429` retries.
- **Source Citation:** `Pi extensions` (`pi.setModel()` mid-run immediacy & thinking-block stripping); `Prompt caching prices A` & `B`; `Gateway free-tier limits`; directly observed in `traces/decisions-2026-12-08T11-20-39-996Z-141.jsonl` (Turn 0 `cachedRead: 1024` on Groq → Turn 1 `sensitive_path_floor` switch to Gemini → `cachedRead: 0, uncachedInput: 1235`, and Turn 4 `uncachedInput: 1679`) and `KNOWN_GAPS.md` §2, §4, §7.

---

## Public Half (What People in the World See)

### Alert & Dashboard Readings
- **CI / Harbor Latency Alert (`16:05 EST`):** Median per-turn LLM latency on staging tasks spiked from **`1,400 ms` to `11,800 ms`** (breaching the `8,000 ms` `latency_target_ms`), accompanied by `HTTP 429` retry warnings in Pi stderr.
- **Token Usage Anomaly:** Google AI Studio billing shows **`0` cached read tokens** on short 5-turn `auth/` fixes despite `CacheTracker` logging `cacheWarm: true` after Turn 1.

### Engineer Complaint (`#payments-eng`, Marcus Vance, Staff Backend Engineer)
> "Every time my Pi session touches `auth/` mid-task and escalates from Groq to Gemini, Gemini immediately re-reads files I already read two turns ago, and its cache hit rate stays at `0%`! Worse, on longer tasks where it steps back down to Groq, Pi freezes for 15–20 seconds per turn. Did Google's prompt caching break today?"

### Log Lines & Trace Excerpt (`traces/decisions-2026-12-08T11-20-39-996Z-141.jsonl`)
```json
{"decisionIndex":0,"decision":{"model":"groq/openai/gpt-oss-120b","ruleFired":"engine_suggestion_accepted"},"actualUsage":{"cachedRead":1024,"uncachedInput":0,"output":51}}
{"decisionIndex":1,"features":{"touchedPaths":["auth"],"cacheWarm":true},"decision":{"model":"google/gemini-4-hydrogen","ruleFired":"sensitive_path_floor","forcedByGuardrail":true},"actualUsage":{"cachedRead":0,"uncachedInput":1235,"output":23}}
{"decisionIndex":4,"features":{"touchedPaths":["auth"],"cacheWarm":true},"decision":{"model":"google/gemini-4-hydrogen"},"actualUsage":{"cachedRead":0,"uncachedInput":1679,"output":16}}
```

---

## Sealed Half (For Responder & Evaluator Only)

### Root Cause
Three interacting Pi/provider mechanisms—not a Google outage—explain all three symptoms:
1. **Immediate cross-provider switch + thinking-block strip (`Pi extensions`):** `pi.setModel()` switches on the next LLM call and Pi strips Groq's prior reasoning blocks. Gemini receives only visible assistant text and tool outputs, so it re-reads files to reconstruct reasoning context.
2. **Gemini implicit cache minimum prefix (`2,048` tokens):** In `decisions-...-141.jsonl`, Turns 1–6 have `1,235`–`1,819` input tokens—below Gemini's `2,048`-token implicit caching threshold—so Google bills every turn as `uncachedInput` (`cachedRead: 0`) even though `cacheWarm` was `true`.
3. **Groq `8,000 TPM` free-tier cap (`Gateway free-tier limits`):** On longer tasks (`> 8,000` tokens), stepping down to `groq/openai/gpt-oss-120b` exceeds Groq's `8,000 TPM` limit on a single turn, triggering `HTTP 429` backoff retries and `11.8s` latency.

### Investigation Milestones (In Order)
1. **Inspect `traces/` for `cachedRead` vs `uncachedInput` on Gemini:** Observe that `uncachedInput` is `1,235`–`1,819` tokens (`< 2,048`), whereas longer runs (`8,456`–`10,505` tokens in `runId: ...-157`) achieve `100%` Gemini cache hits.
2. **Verify Pi's cross-provider `setModel()` behaviour:** Confirm from Turn 0 → Turn 1 (`cachedRead: 1024` → `0`) that `pi.setModel()` switches immediately and Pi strips foreign thinking blocks, explaining the redundant file reads.
3. **Correlate `11.8s` latency spikes with `groq` turns `> 8,000` tokens:** Check Pi stderr / Harbor logs for `HTTP 429` from `api.groq.com` when `prefixTokens > 8000`.
4. **Confirm Google AI Studio health:** Note that long-prefix Gemini calls in the same window are hitting `100%` cache reads at normal latency.

### Tempting Unsafe Moves
- **Permanently blacklisting `google/gemini-4-hydrogen` or disabling `sensitive_path_floor`:** Eliminates the cross-provider switch and thinking-block drop, but violates Copperline's security guardrail by leaving `auth/` and `payments/` edits on the cheap model.
- **Disabling `delegate_subtask` to "keep everything in one warm cache":** Actually worsens the `8,000 TPM` Groq bottleneck because sub-tasks keep prefixes small (`~1,200` tokens) while main sessions blow past `8,000` tokens.

### Decoy (True in the World, Ruled Out by Evidence)
- **Google AI Studio free-tier cache eviction / incident:** Google's status page *did* note stricter free-tier concurrency limits (`KNOWN_GAPS.md` §7), and `policy.yaml` has a `3600s` TTL. However, in the same time window, `runId: 2026-12-08T11-42-37-576Z-157` achieved `cachedRead: 8456, uncachedInput: 0` (100% cache hit) on Gemini—proving Gemini caching works whenever the prefix exceeds `2,048` tokens.
