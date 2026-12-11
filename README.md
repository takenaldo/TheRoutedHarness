# Routed Harness (`routed-harness`) — Cache-Aware Multi-Provider Router for Pi

`routed-harness` is a custom extension for `@earendil-works/pi-coding-agent` that dynamically routes coding turns and isolated sub-tasks across a multi-provider model pool (`groq/openai/gpt-oss-120b` and `google/gemini-4-hydrogen`). It separates advisory decision engines from an authoritative, non-engineer-readable policy (`policy.yaml` / `POLICY.md` `v1.1.0`), prices prompt-cache invalidation before every model switch, and emits per-turn JSONL traces and end-of-task cost receipts.

---

## 1. Pinned Platform, Harbor Version & Agent Adapter

- **Pi Package & Version:** `@earendil-works/pi-coding-agent` (`0.84.1` pinned in `Dockerfile` and `docker-compose.yml`; `^1.8.0` declared in `package.json`)
- **Harbor Version:** `0.1.32` (pinned in `Dockerfile` and `docker-compose.yml`)
- **Harbor Agent Adapter:** `harbor_adapter:PiRoutedAgent` (registered Harbor agent name: `pi-routed`, implemented in `harbor_adapter.py` by subclassing `harbor.agents.installed.pi.Pi`)
- **Container Isolation:** Runs inside Docker (`Dockerfile` + `docker-compose.yml`) as unprivileged `piuser` with `PI_CODING_AGENT_DIR=/home/piuser/.pi/agent`, mounting only the repository workspace (`./:/workspace`) and Docker socket—never host credentials (`~/.ssh`, `~/.aws`).

---

## 2. Quickstart Commands

### 1. Install the Plugin into the Pinned Pi Version (One Command)

```bash
npm install -g @earendil-works/pi-coding-agent@0.84.1 && mkdir -p "${PI_CODING_AGENT_DIR:-$HOME/.pi/agent}/extensions" && rm -rf "${PI_CODING_AGENT_DIR:-$HOME/.pi/agent}/extensions/routed-harness" && cp -R .pi/extensions/routed-harness "${PI_CODING_AGENT_DIR:-$HOME/.pi/agent}/extensions/routed-harness" && cp models.json "${PI_CODING_AGENT_DIR:-$HOME/.pi/agent}/models.json"
```
