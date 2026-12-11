#!/usr/bin/env bash
set -euo pipefail

# Pinned platform and model pool (Requirement 9)
PI_PACKAGE="@earendil-works/pi-coding-agent"
PI_VERSION="${PI_VERSION:-1.8.0}"
FRONTIER_MODEL="google/gemini-4-hydrogen"
CHEAP_MODEL="groq/openai/gpt-oss-120b"
AGENT_ADAPTER="harbor_adapter:PiRoutedAgent"

HELDOUT_TASKS=(
  "swe-rebench/nesquena__hermes-webui-330_interface"
  "swe-rebench/pyinfra-dev__pyinfra-1679_interface"
  "swe-rebench/copier-org__copier-2646"
  "swe-rebench/olofk__fusesoc-776_interface"
  "swe-rebench/sigma67__ytmusicapi-909_interface"
)

usage() {
  echo "Usage: ./run_harbor.sh <A|B|Best|all> [--launch]"
  echo "  A     Pinned frontier baseline (${FRONTIER_MODEL}, routing off)"
  echo "  B     Pinned cheap baseline (${CHEAP_MODEL}, routing off)"
  echo "  Best  Routed Pi harness (routing on, engine=\${ROUTED_ENGINE:-heuristic})"
  echo "  all   Run A, B, and Best sequentially"
  exit 1
}

load_env() {
  local env_file="${1:-.env}"
  [[ -f "${env_file}" ]] || return 0

  while IFS= read -r line || [[ -n "${line}" ]]; do
    line="${line%$'\r'}"
    [[ -z "${line}" || "${line}" =~ ^[[:space:]]*# ]] && continue
    [[ "${line}" != *=* ]] && continue

    local key="${line%%=*}"
    local val="${line#*=}"
    key="${key//[[:space:]]/}"
    val="${val#\"}"
    val="${val%\"}"
    val="${val#\'}"
    val="${val%\'}"

    export "${key}=${val}"
  done < "${env_file}"
}

check_prereqs() {
  command -v harbor >/dev/null 2>&1 || {
    echo "Error: 'harbor' CLI not found in PATH." >&2
    exit 1
  }
  [[ -f "harbor_adapter.py" ]] || {
    echo "Error: 'harbor_adapter.py' not found in $(pwd)." >&2
    exit 1
  }
  [[ -n "${GEMINI_API_KEY:-}" && -n "${GROQ_API_KEY:-}" ]] || {
    echo "Error: Both GEMINI_API_KEY and GROQ_API_KEY must be set in .env or environment." >&2
    exit 1
  }
}

run_configuration() {
  local config="$1"
  local launch_flag="${2:-}"
  local model=""
  local routed_enabled=""

  case "${config}" in
    A)
      model="${FRONTIER_MODEL}"
      routed_enabled="false"
      ;;
    B)
      model="${CHEAP_MODEL}"
      routed_enabled="false"
      ;;
    Best)
      model="${FRONTIER_MODEL}"
      routed_enabled="true"
      ;;
    *)
      usage
      ;;
  esac

  local extra_args=()
  if [[ "${launch_flag}" == "--launch" ]]; then
    extra_args+=(--launch)
  fi

  rm -rf "runs/${config}"
  mkdir -p "runs/${config}" "traces"

  local total="${#HELDOUT_TASKS[@]}"
  local idx=0

  echo "======================================================================"
  echo "Config:   ${config} (${total} tasks)"
  echo "Pi:       ${PI_PACKAGE}@${PI_VERSION}"
  echo "Harbor:   $(harbor --version 2>/dev/null || echo 'unknown')"
  echo "Adapter:  ${AGENT_ADAPTER}"
  echo "Model:    ${model} (routing=${routed_enabled}, engine=${ROUTED_ENGINE:-heuristic})"
  echo "======================================================================"

  for task_id in "${HELDOUT_TASKS[@]}"; do
    idx=$((idx + 1))
    echo ""
    echo "--- [${config}] (${idx}/${total}) ${task_id} ---"

    ROUTED_ENABLED="${routed_enabled}" \
    ROUTED_PINNED_MODEL="${model}" \
    ROUTED_ENGINE="${ROUTED_ENGINE:-heuristic}" \
    PYTHONPATH=. harbor run \
      -t "${task_id}" \
      -a "${AGENT_ADAPTER}" \
      -m "${model}" \
      --ak "version=${PI_VERSION}" \
      -n 1 \
      --jobs-dir "runs/${config}" \
      "${extra_args[@]}"
  done

  if [[ "${config}" == "Best" ]]; then
    find "runs/Best" -type f -name "decisions-*.jsonl" -exec cp -f {} traces/ \;
  fi
}

main() {
  local target="${1:-}"
  local launch_flag="${2:-}"

  [[ -n "${target}" ]] || usage
  [[ -z "${launch_flag}" || "${launch_flag}" == "--launch" ]] || usage

  load_env ".env"
  check_prereqs

  if [[ "${target}" == "all" ]]; then
    for cfg in A B Best; do
      run_configuration "${cfg}" "${launch_flag}"
    done
  else
    run_configuration "${target}" "${launch_flag}"
  fi
}

main "$@"