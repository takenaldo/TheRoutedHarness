import os
import shlex
from pathlib import Path

from harbor.agents.installed.pi import Pi
from harbor.environments.base import BaseEnvironment
from harbor.models.agent.context import AgentContext


class PiRoutedAgent(Pi):
    """Harbor adapter that loads routed-harness into Pi and exports JSONL traces."""

    @staticmethod
    def name() -> str:
        return "pi-routed"

    async def setup(self, environment: BaseEnvironment) -> None:
        # 1. Run Harbor's built-in Pi installation inside the task container
        await super().setup(environment)

        repo_root = Path(__file__).resolve().parent
        extension_dir = repo_root / ".pi" / "extensions" / "routed-harness"
        models_file = repo_root / "models.json"
        policy_file = repo_root / "policy.yaml"

        for required in (extension_dir, models_file, policy_file):
            if not required.exists():
                raise FileNotFoundError(
                    f"Missing required artifact: {required}")

        # 2. Upload routed-harness, models.json, and policy.yaml into the container
        await environment.exec("mkdir -p /tmp/routed-harness-stage")
        await environment.upload_dir(
            source_dir=extension_dir,
            target_dir="/tmp/routed-harness-stage/routed-harness",
        )
        await environment.upload_file(
            source_path=models_file,
            target_path="/tmp/routed-harness-stage/models.json",
        )
        await environment.upload_file(
            source_path=policy_file,
            target_path="/tmp/routed-harness-stage/policy.yaml",
        )

        # Install into Pi's global agent directory (no trust prompt) and task workdir
        install_cmd = (
            'AGENT_DIR="${PI_CODING_AGENT_DIR:-$HOME/.pi/agent}" && '
            'mkdir -p "$AGENT_DIR/extensions" /logs/agent && '
            'rm -rf "$AGENT_DIR/extensions/routed-harness" && '
            'cp -R /tmp/routed-harness-stage/routed-harness "$AGENT_DIR/extensions/routed-harness" && '
            'cp /tmp/routed-harness-stage/models.json "$AGENT_DIR/models.json" && '
            'cp /tmp/routed-harness-stage/policy.yaml ./policy.yaml'
        )
        await environment.exec(install_cmd)

        # 3. Persist both provider API keys & routing flags so mid-run switches succeed
        env_keys = [
            "GROQ_API_KEY",
            "GEMINI_API_KEY",
            "ROUTED_ENGINE",
            "ROUTED_ENABLED",
            "HOSTED_ROUTER_URL",
            "HOSTED_ROUTER_API_KEY",
            "HOSTED_ROUTER_MODEL",
        ]
        exports = ['export ROUTED_TRACE_DIR="/logs/agent"']
        for key in env_keys:
            val = os.environ.get(key)
            if val:
                exports.append(f"export {key}={shlex.quote(val)}")

        env_script = "\n".join(exports) + "\n"
        await environment.exec(
            f"cat << 'EOF' > /tmp/routed_env.sh\n{env_script}EOF"
        )

    def create_run_agent_commands(self, instruction: str):
        commands = super().create_run_agent_commands(instruction)
        if commands:
            last = commands[-1]
            # Source dual-provider env vars before Pi starts and guarantee trace export
            last.command = (
                "source /tmp/routed_env.sh 2>/dev/null || true; "
                f"{last.command}
            "
                "EXIT_CODE=$?; "
                "mkdir -p /logs/agent && "
                "cp -f ./traces/decisions-*.jsonl /logs/agent/ 2>/dev/null || true; "
                "exit $EXIT_CODE"
            )
        return commands

    async def run(
        self,
        instruction: str,
        environment: BaseEnvironment,
        context: AgentContext,
    ) -> None:
        await super().run(instruction, environment, context)
