# Held-Out Benchmark Results (`HELDOUT.md`)

Evaluated on the 5 shared SWE-rebench held-out task IDs in `HELDOUT.md` via Harbor (`0.1.32`), `@earendil-works/pi-coding-agent` (`0.84.1`), and `harbor_adapter:PiRoutedAgent`. All token and USD figures use the published December 2026 pay-as-you-go rate sheet in `POLICY.md` (`v1.1.0`), computed directly from `runs/A/**/result.json`, `runs/B/**/result.json`, and `agent/pi.txt`.

---

## 1. Summary Comparison Across Configurations (`A`, `B`, `Best`)

| Metric                                       |    Config A (`google/gemini-4-hydrogen`, pinned) |   Config B (`groq/openai/gpt-oss-120b`, pinned) | Config Best (`routed-harness` + `HeuristicEngine`) |
| :------------------------------------------- | -----------------------------------------------: | ----------------------------------------------: | -------------------------------------------------: |
| **Tasks Passed / Held-Out Total**            |                                 `0 / 5` (`0.0%`) |                                `0 / 5` (`0.0%`) |       `0 / 5` _(not yet executed in `runs/Best/`)_ |
| **Total Modeled Spend (5 Tasks)**            |                                      `$0.202518` |                                     `$0.009015` |         `N/A` _(no `runs/Best/` trials committed)_ |
| **Cost per Passed Task (Total)**             |                                 `N/A (0 passed)` |                                `N/A (0 passed)` |                                              `N/A` |
| **— Cached Input Cost (Total)**              |        `$0.013188` (`175,838` tok @ `$0.075/1M`) |          `$0.001262` (`7,424` tok @ `$0.17/1M`) |                                              `N/A` |
| **— Uncached Input Cost (Total)**            |          `$0.121088` (`80,725` tok @ `$1.50/1M`) |         `$0.007175` (`21,743` tok @ `$0.33/1M`) |                                              `N/A` |
| **— Output Cost (Total)**                    |           `$0.068242` (`9,099` tok @ `$7.50/1M`) |            `$0.000578` (`814` tok @ `$0.71/1M`) |                                              `N/A` |
| **Cache Hit Rate (`cached / total input`)**  |                   `68.54%` (`175,838 / 256,563`) |                     `25.45%` (`7,424 / 29,167`) |                                              `N/A` |
| **Median Latency per LLM Call**              |          `3,615.5 ms` (`n = 22` completed calls) |           `771.5 ms` (`n = 12` completed calls) |                                              `N/A` |
| **Wall-Clock Time per Task (Trial / Agent)** | Mean `97.47 s` (Med `76.26 s`) / Agent `31.73 s` | Mean `93.98 s` (Med `78.44 s`) / Agent `3.33 s` |                                              `N/A` |
| **Model Switches (Total across 5 Tasks)**    |                                              `0` |                                             `0` |                                              `N/A` |

---

## 2. Per-Task Breakdown from Committed Harbor Runs

| Held-Out Task ID                                   | Config A Pass | Config A Tokens (`uncached / cached / out`) | Config A Cost | Config A Trial Wall | Config B Pass | Config B Tokens (`uncached / cached / out`) | Config B Cost | Config B Trial Wall | Best Status |
| :------------------------------------------------- | :-----------: | ------------------------------------------: | ------------: | ------------------: | :-----------: | ------------------------------------------: | ------------: | ------------------: | :---------- |
| `swe-rebench/nesquena__hermes-webui-330_interface` |      `0`      |                     `18,412 / 14,506 / 459` |   `$0.032148` |           `76.26 s` |      `0`      |                           `4,189 / 0 / 144` |   `$0.001485` |           `78.44 s` | Pending     |
| `swe-rebench/pyinfra-dev__pyinfra-1679_interface`  |      `0`      |                  `60,588 / 161,332 / 8,599` |   `$0.167474` |          `186.15 s` |      `0`      |                           `1,957 / 0 / 120` |   `$0.000731` |           `68.58 s` | Pending     |
| `swe-rebench/copier-org__copier-2646`              |      `0`      |                            `1,725 / 0 / 41` |   `$0.002895` |           `83.69 s` |      `0`      |                       `6,542 / 6,400 / 295` |   `$0.003456` |           `71.94 s` | Pending     |
| `swe-rebench/olofk__fusesoc-776_interface`         |      `0`      |                    `0 / 0 / 0` _(HTTP 429)_ |   `$0.000000` |           `74.19 s` |      `0`      |                        `4,131 / 1,024 / 98` |   `$0.001607` |          `127.49 s` | Pending     |
| `swe-rebench/sigma67__ytmusicapi-909_interface`    |      `0`      |                    `0 / 0 / 0` _(HTTP 429)_ |   `$0.000000` |           `67.05 s` |      `0`      |                           `4,924 / 0 / 157` |   `$0.001736` |          `123.45 s` | Pending     |

---

## 3. Honest Assessment: Where `Best` Did Worse Than `A` (and Why Runs Aborted Early)

1. **`Best` Has Zero Held-Out Completion vs. Config A's Partial Execution:** `runs/Best/` has not yet been executed on the 5 `HELDOUT.md` tasks (`0 / 5` completed), whereas Config A executed 22 LLM calls (`256,563` input tokens, `9,099` output tokens, `68.54%` cache hit rate) across the first three tasks before Google AI Studio's free-tier daily quota was exhausted (`retryDelay: 38949s` on tasks 4 and 5).
2. **Extension Runtime Method Mismatch in `runs/A` and `runs/B`:** Inspecting `runs/{A,B}/**/agent/pi.txt` shows Pi loaded `/root/.pi/agent/extensions/routed-harness/index.ts`, which logged `Extension error: cache.getState is not a function`, `Cannot read properties of undefined (reading 'undefined')`, and `logger.finalizeOutcome is not a function` because `index.ts` called legacy method names instead of `cache.state()` (`economics.ts`) and `logger.finalizeTask()` (`telemetry.ts`). Fixing those call sites in `index.ts` and waiting for free-tier quota reset (or using paid-tier keys) is required before running `runs/Best/`.
3. **Free-Tier Throughput Walls on Both Baselines:** Every Config A trial terminated on Google AI Studio `HTTP 429` (`Too Many Requests`), and every Config B trial terminated on Groq free-tier `8,000 TPM` limits (`HTTP 429` / `HTTP 413` once context exceeded ~4k–6k tokens), explaining why both baselines scored `0 / 5` on full SWE-rebench tasks.

```[cite: 226]

```
