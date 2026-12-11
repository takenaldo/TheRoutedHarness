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
        await super().setup(environment)

        repo_root = Path(__file__).resolve().parent
        extension_dir = repo_root / ".pi" / "extensions" / "routed-harness"
        models_file = repo_root / "models.json"
        policy_file = repo_root / "policy.yaml"

        for required in (extension_dir, models_file, policy_file):
            if not required.exists():
                raise FileNotFoundError(f"Missing required artifact: {required}")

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

        install_cmd = (
            'AGENT_DIR="${PI_CODING_AGENT_DIR:-$HOME/.pi/agent}" && '
            'mkdir -p "$AGENT_DIR/extensions" /logs/agent && '
            'rm -rf "$AGENT_DIR/extensions/routed-harness" && '
            'cp -R /tmp/routed-harness-stage/routed-harness "$AGENT_DIR/extensions/routed-harness" && '
            'cp /tmp/routed-harness-stage/models.json "$AGENT_DIR/models.json" && '
            'cp /tmp/routed-harness-stage/policy.yaml ./policy.yaml'
        )
        await environment.exec(install_cmd)

        env_keys = [
            "GROQ_API_KEY",
            "GEMINI_API_KEY",
            "ROUTED_ENGINE",
            "ROUTED_ENABLED",
            "ROUTED_PINNED_MODEL",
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
            f"cat << 'EOF' > /tmp/routed_env.sh\n{env_script}EOF\nchmod 644 /tmp/routed_env.sh"
        )

    async def exec_as_agent(
        self,
        environment: BaseEnvironment,
        command: str,
        *args,
        **kwargs,
    ):
        wrapped = f"source /tmp/routed_env.sh 2>/dev/null || true; {command}"
        return await super().exec_as_agent(environment, wrapped, *args, **kwargs)

    async def run(
        self,
        instruction: str,
        environment: BaseEnvironment,
        context: AgentContext,
    ) -> None:
        try:
            await super().run(instruction, environment, context)
        finally:
            await environment.exec(
                "mkdir -p /logs/agent && cp -f ./traces/decisions-*.jsonl /logs/agent/ 2>/dev/null || true"
            )
