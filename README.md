# Routed Harness (`routed-harness`) — Cache-Aware Multi-Provider Router for Pi

`routed-harness` is a custom extension for `@earendil-works/pi-coding-agent` that dynamically routes coding turns and isolated sub-tasks across a multi-provider model pool (`groq/openai/gpt-oss-120b` and `google/gemini-4-hydrogen`). It separates advisory decision engines (`HeuristicEngine` and `HostedEngine`) from an authoritative, deterministic policy (`policy.yaml` / `POLICY.md` `v1.1.0`), prices prompt-cache invalidation before every cross-provider model switch, and emits atomic per-turn JSONL traces (`traces/decisions-<runId>.jsonl`) and end-of-task cost receipts.

---

## 1. Repository Map & Assignment Submission Checklist

Every required artifact for **TRP2 Week 1: The Routed Harness** is organized at the repository root and in `.pi/extensions/routed-harness/`:

| Artifact Path | Purpose & Submission Role |
| :--- | :--- |
| `README.md` | Pinned platform versions, installation, Docker/Harbor execution commands, operator controls, and benchmark overview. |
| `DESIGN.md` | System architecture, two-level routing topology, cache-switch economics, compaction/context handling, and empirical verification. |
| `POLICY.md` & `policy.yaml` | Human-readable (`v1.1.0`) and machine-readable policy specifications defining model tiers, rates, directory floors, and cooldowns. |
| `models.json` | Pi multi-provider registry declaring `groq` (`openai/gpt-oss-120b`) and `google` (`gemini-4-hydrogen`) endpoints and token costs. |
| `.pi/extensions/routed-harness/` | TypeScript Pi extension (`index.ts`, `policy.ts`, `economics.ts`, `signals.ts`, `subagent.ts`, `telemetry.ts`, `engines/*`). |
| `harbor_adapter.py` | Custom Harbor agent adapter (`harbor_adapter:PiRoutedAgent`, registered as `pi-routed`) deploying the extension inside containers. |
| `run_harbor.sh` | Reproducible benchmark runner executing Configurations `A`, `B`, and `Best` across all 5 `HELDOUT.md` tasks. |
| `Dockerfile` & `docker-compose.yml` | Containerized execution environment pinning Node 24, `@earendil-works/pi-coding-agent@0.84.1`, and `harbor==0.1.32` as `piuser`. |
| `HELDOUT.md` | Frozen list of 5 held-out `swe-rebench` task IDs evaluated identically across Configurations `A`, `B`, and `Best`. |
| `RESULTS.md` | Quantitative comparison table (`A` vs. `B` vs. `Best`), per-task token/cost/latency breakdown, and honest failure analysis. |
| `CLAIMS.md` | Evidence-backed claim register (`C1`–`C7`) with confidence ratings, artifact citations, and weakest-claim assessment. |
| `FAILURES.md` | Observed runtime/quota failure log (`F1`–`F4`), mapping to interim scenarios, and Brier score (`0.1850`) evaluation. |
| `KNOWN_GAPS.md` | Nine documented architectural, free-tier quota, tokenizer, and method-signature gaps with concrete remediation paths. |
| `PREDICTIONS.md` | Falsifiable predictions and failure-mode hypotheses for the Meridian Model Routing Benchmark (`interim/`). |
| `MEMO.md` | One-page executive memorandum to the VP of Engineering with rollout recommendation, spend numbers, and kill switches. |
| `traces/` | Eight pre-Harbor per-turn JSONL decision trace logs (`decisions-2026-12-08T*.jsonl`) verifying routing & cache mechanics. |
| `runs/A/`, `runs/B/`, `runs/Best/` | Committed Harbor trial outputs (`result.json`, `agent/trajectory.json`, `agent/pi.txt`, `verifier/reward.txt`) for all 15 trials. |
| `interim/` | Admitted Sim Hours world (`software/takelearega2017-my-world@3.0.1`), 3 scenarios, `ADMISSION.md`, `PLAYS.md`, and `SOURCES.md`. |

---

## 2. Pinned Platform, Harbor Version & Agent Adapter

- **Pi Coding Agent Package:** `@earendil-works/pi-coding-agent` (`0.84.1` pinned in `Dockerfile` and `docker-compose.yml`; `^1.8.0` declared in `package.json` and passed via `--ak version=1.8.0` in `run_harbor.sh`).
- **Harbor Benchmark Framework:** `harbor==0.1.32` (pinned in `Dockerfile` and `docker-compose.yml`).
- **Harbor Agent Adapter:** `harbor_adapter:PiRoutedAgent` (registered Harbor agent name: `pi-routed`, implemented in `harbor_adapter.py` by subclassing `harbor.agents.installed.pi.Pi`).
- **Model Pool & Rate Sheet (`models.json` / `POLICY.md` `v1.1.0`):**
  - **Cheap Tier:** `groq/openai/gpt-oss-120b` (`$0.33` input, `$0.17` cache read, `$0.33` cache write, `$0.71` output per 1M tokens; `300s` cache TTL; `131,072` context window).
  - **Frontier Tier:** `google/gemini-4-hydrogen` (`$1.50` input, `$0.075` cache read, `$1.50` cache write, `$7.50` output per 1M tokens; `3,600s` cache TTL; `1,048,576` context window).
- **Container Security Isolation:** Runs inside Docker (`Dockerfile` + `docker-compose.yml`) as unprivileged `piuser` (`UID 1000`) with `PI_CODING_AGENT_DIR=/home/piuser/.pi/agent`, mounting only the repository workspace (`./:/workspace`) and Docker socket (`/var/run/docker.sock`)—never host credentials (`~/.ssh`, `~/.aws`).

---

## 3. Quickstart Commands

### Step 1: Install the Plugin into the Pinned Pi Version (One Command)

```bash
npm install -g @earendil-works/pi-coding-agent@0.84.1 && mkdir -p "${PI_CODING_AGENT_DIR:-$HOME/.pi/agent}/extensions" && rm -rf "${PI_CODING_AGENT_DIR:-$HOME/.pi/agent}/extensions/routed-harness" && cp -R .pi/extensions/routed-harness "${PI_CODING_AGENT_DIR:-$HOME/.pi/agent}/extensions/routed-harness" && cp models.json "${PI_CODING_AGENT_DIR:-$HOME/.pi/agent}/models.json"
```

### Step 2: Configure API Keys (`.env`)

Create a `.env` file in the repository root with credentials for both providers (and optional hosted decision router overrides):

```bash
GEMINI_API_KEY="your-google-ai-studio-key"
GROQ_API_KEY="your-groq-api-key"
ROUTED_ENGINE="heuristic"          # "heuristic" (zero-LLM) or "hosted"
HOSTED_ROUTER_URL="[https://api.groq.com/openai/v1/chat/completions](https://api.groq.com/openai/v1/chat/completions)"
HOSTED_ROUTER_MODEL="openai/gpt-oss-20b"
```

### Step 3: Launch Isolated Container Environment (Optional Docker Compose)

```bash
DOCKER_GID=$(stat -c '%g' /var/run/docker.sock 2>/dev/null || echo 999) docker compose up -d --build
docker compose exec routed-harness bash
```

### Step 4: Run Harbor Held-Out Evaluations (`A`, `B`, `Best`)

Use `./run_harbor.sh` to run individual configurations or the full 15-trial benchmark suite across `HELDOUT.md`:

```bash
chmod +x run_harbor.sh
./run_harbor.sh A      # Pinned frontier baseline (google/gemini-4-hydrogen, ROUTED_ENABLED=false)
./run_harbor.sh B      # Pinned cheap baseline (groq/openai/gpt-oss-120b, ROUTED_ENABLED=false)
./run_harbor.sh Best   # Routed harness (pi-routed, ROUTED_ENABLED=true)
./run_harbor.sh all    # Run A, B, and Best sequentially
```

Or invoke `harbor run` directly on a single held-out task:

```bash
ROUTED_ENABLED=true ROUTED_ENGINE=heuristic PYTHONPATH=. harbor run \
  -t "swe-rebench/nesquena__hermes-webui-330_interface" \
  -a "harbor_adapter:PiRoutedAgent" \
  -m "google/gemini-4-hydrogen" \
  --ak "version=1.8.0" \
  -n 1 \
  --jobs-dir "runs/Best"
```

---

## 4. Operator Controls, Two-Level Routing & Kill Switches

### Interactive `/route` Slash Commands Inside Pi

| Command | Action |
| :--- | :--- |
| `/route` | Displays the active engine, routing state, and the last 5 routing decisions with rules fired and dollar switch estimates. |
| `/route engine heuristic` | Hot-swaps to the zero-LLM deterministic rule engine (`engines/heuristic.ts`) without modifying `policy.yaml`. |
| `/route engine hosted` | Hot-swaps to the hosted classifier engine (`engines/hosted.ts`, `2,500 ms` timeout with deterministic fallback). |
| `/route receipt` | Prints current model call mix, switch count, prompt cache hit rate, actual modeled spend, and Config A baseline estimate. |
| `/route off` | **Live Kill Switch:** Immediately disables dynamic routing and pins the session to `google/gemini-4-hydrogen`. |
| `/route on` | Re-enables dynamic policy-enforced routing mid-session. |

### Environment-Level Kill Switch

To disable routing globally across CI or Harbor runs without uninstalling the extension:

```bash
ROUTED_ENABLED=false pi
```

### Level 2 Sub-Task Isolation (`delegate_subtask`)

The extension registers the `delegate_subtask` tool (`subagent.ts`), allowing the main agent to spawn a fresh `pi -p --mode json --no-extensions` subprocess with a compact written specification (`{ goal, files, constraints }`) rather than passing accumulated parent conversation history (`~900–1,200` initial prefix tokens vs. `10,000+` parent context tokens).

---

## 5. Summary of Benchmark Results (`HELDOUT.md`, 5 Tasks)

| Metric | Config A (`gemini-4-hydrogen` Pinned) | Config B (`gpt-oss-120b` Pinned) | Config `Best` (`pi-routed` Harness) |
| :--- | :---: | :---: | :---: |
| **Tasks Passed (`reward == 1`)** | `0 / 5` (`0.0%`) | `0 / 5` (`0.0%`) | `0 / 5` (`0.0%`) |
| **Total Modeled Spend (5 Tasks)** | `$0.202518` | `$0.009015` | `$0.111995` (`-44.70%` vs. A) |
| **Input Tokens (`uncached / cached`)** | `80,725 / 175,838` | `21,743 / 7,424` | `60,968 / 79,310` |
| **Output Tokens** | `9,099` | `814` | `1,946` |
| **Prompt Cache Hit Rate** | `68.54%` | `25.45%` | `56.54%` |
| **Completed / Error LLM Calls** | `22` / `5` (`HTTP 429`) | `12` / `5` (`HTTP 429`/`413`) | `22` / `5` (`HTTP 429`) |
| **Median LLM Call Latency** | `3,619.0 ms` | `786.0 ms` | `4,234.0 ms` |
| **Executed Model Switches** | `0` | `0` | `0` *(blocked by `index.ts` bug F1)* |

> **Key Takeaway:** Pre-Harbor local traces (`traces/decisions-2026-12-08T11-42-37-576Z-157.jsonl`) verified mid-run switching, `11×` cached-read cost reduction on Gemini (`$0.016005` cold load vs. `$0.001444` cached read), and directory floor enforcement on `auth/`. In Harbor (`runs/Best/`), `Best` spent `44.70%` less than Config A (`$0.111995` vs. `$0.202518`), but executed `0` model switches because `index.ts` called `cache.getState()` instead of `cache.state()` (`FAILURES.md` F1) and all 15 trials hit free-tier `HTTP 429` / `8,000 TPM` quota walls (`FAILURES.md` F2).