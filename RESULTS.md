# Held-Out Benchmark Results (`HELDOUT.md`)

Evaluated across all 5 shared `swe-rebench` held-out task IDs in `HELDOUT.md` via Harbor (`0.1.32`), `@earendil-works/pi-coding-agent` (`0.84.1` container / `1.8.0` adapter arg), and `harbor_adapter:PiRoutedAgent` (`15` total committed Harbor trials: `5` in `runs/A/`, `5` in `runs/B/`, and `5` in `runs/Best/`). All token and USD figures use the published December 2026 pay-as-you-go rate sheet in `POLICY.md` (`v1.1.0`), computed directly from `runs/{A,B,Best}/**/result.json`, `agent/pi/sessions/*.jsonl`, and `agent/trajectory.json`.

---

## 1. Summary Comparison Across Configurations (`A`, `B`, `Best`)

| Metric                                         |  Config A (`google/gemini-4-hydrogen`, pinned)   |  Config B (`groq/openai/gpt-oss-120b`, pinned)  |   Config `Best` (`pi-routed` / `routed-harness`)   |
| :--------------------------------------------- | :----------------------------------------------: | :---------------------------------------------: | :------------------------------------------------: |
| **Tasks Passed / Held-Out Total**              |                 `0 / 5` (`0.0%`)                 |                `0 / 5` (`0.0%`)                 |                  `0 / 5` (`0.0%`)                  |
| **Total Modeled Spend (5 Tasks)**              |                   `$0.202518`                    |          `$0.009015` (`-95.55%` vs. A)          |           `$0.111995` (`-44.70%` vs. A)            |
| **Cost per Passed Task (Total)**               |                 `N/A (0 passed)`                 |                `N/A (0 passed)`                 |                  `N/A (0 passed)`                  |
| **— Cached Input Cost (Total)**                |    `$0.013188` (`175,838` tok @ `$0.075/1M`)     |     `$0.001262` (`7,424` tok @ `$0.17/1M`)      |      `$0.005948` (`79,310` tok @ `$0.075/1M`)      |
| **— Uncached Input Cost (Total)**              |     `$0.121088` (`80,725` tok @ `$1.50/1M`)      |     `$0.007175` (`21,743` tok @ `$0.33/1M`)     |      `$0.091452` (`60,968` tok @ `$1.50/1M`)       |
| **— Output Cost (Total)**                      |      `$0.068242` (`9,099` tok @ `$7.50/1M`)      |      `$0.000578` (`814` tok @ `$0.71/1M`)       |       `$0.014595` (`1,946` tok @ `$7.50/1M`)       |
| **Total Input Tokens (`uncached + cached`)**   |                    `256,563`                     |                    `29,167`                     |                     `140,278`                      |
| **Cache Hit Rate (`cached / total input`)**    |          `68.54%` (`175,838 / 256,563`)          |           `25.45%` (`7,424 / 29,167`)           |           `56.54%` (`79,310 / 140,278`)            |
| **LLM Calls (`completed / HTTP 429-413 err`)** |     `22` completed / `5` error (`27` total)      |     `12` completed / `5` error (`17` total)     |      `22` completed / `5` error (`27` total)       |
| **Median Latency per LLM Call (Inter-Msg)**    | `3,619.0 ms` (`n = 22`, range `1,524–36,359 ms`) |   `786.0 ms` (`n = 12`, range `405–1,681 ms`)   |  `4,234.0 ms` (`n = 22`, range `1,940–24,582 ms`)  |
| **Median Trajectory Step Latency**             |          `3,123.0 ms` (`n = 27` steps)           |           `586.0 ms` (`n = 17` steps)           |           `4,229.0 ms` (`n = 27` steps)            |
| **Wall-Clock Time per Task (Trial / Agent)**   | Mean `97.47 s` (Med `76.26 s`) / Agent `31.73 s` | Mean `93.98 s` (Med `78.44 s`) / Agent `3.33 s` | Mean `180.56 s` (Med `167.81 s`) / Agent `34.24 s` |
| **Model Switches Executed (5 Tasks)**          |                       `0`                        |                       `0`                       |        `0` _(blocked by `index.ts` bug F1)_        |

---

## 2. Per-Task Breakdown Across All 15 Committed Harbor Trials

| Held-Out Task ID                                   |  Config  | Pass | Calls (`ok/err`) | Tokens (`uncached / cached / out`) | Modeled Cost | Cache Hit | Trial Wall | Agent Exec |
| :------------------------------------------------- | :------: | :--: | :--------------: | :--------------------------------: | :----------: | :-------: | :--------: | :--------: |
| `swe-rebench/nesquena__hermes-webui-330_interface` |  **A**   | `0`  |     `6 / 1`      |      `18,412 / 14,506 / 459`       | `$0.032148`  | `44.07%`  | `76.26 s`  | `19.28 s`  |
| `swe-rebench/nesquena__hermes-webui-330_interface` |  **B**   | `0`  |     `2 / 1`      |         `4,189 / 0 / 144`          | `$0.001485`  |  `0.00%`  | `78.44 s`  |  `3.41 s`  |
| `swe-rebench/nesquena__hermes-webui-330_interface` | **Best** | `0`  |     `9 / 1`      |      `27,049 / 21,828 / 610`       | `$0.046786`  | `44.66%`  | `239.65 s` | `97.05 s`  |
| `swe-rebench/pyinfra-dev__pyinfra-1679_interface`  |  **A**   | `0`  |     `15 / 1`     |     `60,588 / 161,332 / 8,599`     | `$0.167474`  | `72.70%`  | `186.15 s` | `128.57 s` |
| `swe-rebench/pyinfra-dev__pyinfra-1679_interface`  |  **B**   | `0`  |     `1 / 1`      |         `1,957 / 0 / 120`          | `$0.000731`  |  `0.00%`  | `68.58 s`  |  `2.48 s`  |
| `swe-rebench/pyinfra-dev__pyinfra-1679_interface`  | **Best** | `0`  |     `8 / 1`      |      `22,446 / 51,741 / 817`       | `$0.043677`  | `69.74%`  | `167.81 s` | `39.58 s`  |
| `swe-rebench/copier-org__copier-2646`              |  **A**   | `0`  |     `1 / 1`      |          `1,725 / 0 / 41`          | `$0.002895`  |  `0.00%`  | `83.69 s`  |  `6.21 s`  |
| `swe-rebench/copier-org__copier-2646`              |  **B**   | `0`  |     `5 / 1`      |       `6,542 / 6,400 / 295`        | `$0.003456`  | `49.45%`  | `71.94 s`  |  `5.12 s`  |
| `swe-rebench/copier-org__copier-2646`              | **Best** | `0`  |     `5 / 1`      |       `11,473 / 5,741 / 519`       | `$0.021533`  | `33.35%`  | `189.97 s` | `29.08 s`  |
| `swe-rebench/olofk__fusesoc-776_interface`         |  **A**   | `0`  |     `0 / 1`      |      `0 / 0 / 0` _(HTTP 429)_      | `$0.000000`  |  `0.00%`  | `74.19 s`  |  `2.05 s`  |
| `swe-rebench/olofk__fusesoc-776_interface`         |  **B**   | `0`  |     `2 / 1`      |        `4,131 / 1,024 / 98`        | `$0.001607`  | `19.86%`  | `127.49 s` |  `2.72 s`  |
| `swe-rebench/olofk__fusesoc-776_interface`         | **Best** | `0`  |     `0 / 1`      |      `0 / 0 / 0` _(HTTP 429)_      | `$0.000000`  |  `0.00%`  | `160.60 s` |  `2.22 s`  |
| `swe-rebench/sigma67__ytmusicapi-909_interface`    |  **A**   | `0`  |     `0 / 1`      |      `0 / 0 / 0` _(HTTP 429)_      | `$0.000000`  |  `0.00%`  | `67.05 s`  |  `2.52 s`  |
| `swe-rebench/sigma67__ytmusicapi-909_interface`    |  **B**   | `0`  |     `2 / 1`      |         `4,924 / 0 / 157`          | `$0.001736`  |  `0.00%`  | `123.45 s` |  `2.92 s`  |
| `swe-rebench/sigma67__ytmusicapi-909_interface`    | **Best** | `0`  |     `0 / 1`      |      `0 / 0 / 0` _(HTTP 429)_      | `$0.000000`  |  `0.00%`  | `144.77 s` |  `3.30 s`  |

---

## 3. Honest Assessment: Where `Best` Did Worse Than `A` (and Why `Best` Executed 0 Switches)

1. **Zero Dynamic Model Switches Executed Due to `index.ts` Method-Signature Drift (`FAILURES.md` F1):**
   In all 5 `runs/Best/` trials (`runs/Best/**/agent/pi.txt`), Pi successfully loaded `/root/.pi/agent/extensions/routed-harness/index.ts`, but `turn_start` immediately threw `Extension error: cache.getState is not a function` because `index.ts` called `cache.getSummary()` / `cache.getState()` and `logger.finalizeOutcome()` instead of `cache.state()` (`economics.ts`) and `logger.finalizeTask()` (`telemetry.ts`). Because `turn_start` aborted before reaching `await pi.setModel(targetModel)`, Pi stayed pinned to its CLI seed model (`google/gemini-4-hydrogen`) for all `22` completed calls (`0` switches to `groq/openai/gpt-oss-120b`), and container-side `traces/decisions-*.jsonl` files were never written.
2. **Higher Median LLM Latency (`4,234.0 ms` vs. `3,619.0 ms`, `+17.0%`) & Longer Trial Wall Time (`180.56 s` vs. `97.47 s`):**
   Because `Best` failed to route early reconnaissance turns onto Groq (`786.0 ms` median latency in Config B), all `22` completed turns ran on Gemini (`4,234.0 ms` median latency), and container image pull/setup overhead nearly doubled mean trial wall time from `97.47 s` (`A`) to `180.56 s` (`Best`).
3. **Lower Prompt Cache Hit Rate (`56.54%` vs. `68.54%`, `-12.00 pp`) & Equal `0 / 5` Solve Rate:**
   Although `Best` spent `44.70%` less in total modeled USD (`$0.111995` vs. `$0.202518`)—driven by shorter reasoning output (`1,946` vs. `9,099` output tokens) and a more even 22-call spread across the first three tasks (`9`, `8`, `5` calls vs. `6`, `15`, `1` in Config A)—its cache hit rate was `12.00` percentage points lower than Config A (`56.54%` vs. `68.54%`), and all 5 tasks still terminated on Google AI Studio free-tier `HTTP 429` quota exhaustion (`0 / 5` passed).
