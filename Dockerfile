# Pin Node 24 LTS slim image for @earendil-works/pi-coding-agent
FROM node:24-bookworm-slim

# Pin versions for Requirement 9 (reproducibility & grading verification)
ARG PI_VERSION=0.84.1
ARG HARBOR_VERSION=0.1.32

ENV DEBIAN_FRONTEND=noninteractive \
    PI_CODING_AGENT_DIR=/home/piuser/.pi/agent \
    UV_TOOL_BIN_DIR=/usr/local/bin \
    UV_TOOL_DIR=/opt/uv/tools

# 1. Install system tools, Python 3, and Docker CLI (needed by Harbor to launch task containers)
RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates \
    curl \
    git \
    jq \
    ripgrep \
    fd-find \
    python3 \
    python3-pip \
    python3-venv \
    gnupg \
    lsb-release \
    && install -m 0755 -d /etc/apt/keyrings \
    && curl -fsSL https://download.docker.com/linux/debian/gpg -o /etc/apt/keyrings/docker.asc \
    && chmod a+r /etc/apt/keyrings/docker.asc \
    && echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/debian $(. /etc/os-release && echo "$VERSION_CODENAME") stable" \
       > /etc/apt/sources.list.d/docker.list \
    && apt-get update && apt-get install -y --no-install-recommends docker-ce-cli \
    && rm -rf /var/lib/apt/lists/*

# 2. Install pinned @earendil-works/pi-coding-agent globally
RUN npm install -g "@earendil-works/pi-coding-agent@${PI_VERSION}" \
    && npm cache clean --force

# 3. Install uv and pinned Harbor CLI, then grant read/traverse/execute permissions
RUN umask 022 \
    && curl -LsSf https://astral.sh/uv/install.sh | env UV_INSTALL_DIR=/usr/local/bin sh \
    && uv tool install "harbor==${HARBOR_VERSION}" \
    && mkdir -p /opt/uv/tools \
    && chmod -R a+rX /opt/uv/tools \
    && chmod a+rx /usr/local/bin/harbor /usr/local/bin/uv /usr/local/bin/uvx

# 4. Create unprivileged user (reuse existing node user at UID 1000 or create piuser)
RUN usermod -l piuser -d /home/piuser -m node \
    && groupmod -n piuser node \
    && mkdir -p /home/piuser/.pi/agent/extensions /workspace \
    && chown -R piuser:piuser /home/piuser /workspace


# Match container 'docker' group GID to host /var/run/docker.sock
ARG DOCKER_GID=999
RUN id -u piuser >/dev/null 2>&1 || useradd -m -s /bin/bash piuser \
    && groupadd -for -g ${DOCKER_GID} docker \
    && usermod -aG docker piuser \
    && mkdir -p /workspace /home/piuser/.pi/agent/extensions \
    && chown -R piuser:piuser /workspace /home/piuser

USER piuser
WORKDIR /workspace

# 5. Copy project files and link your extension into Pi's agent directory
# COPY --chown=piuser:piuser package*.json policy.yaml ./
# esxitCOPY --chown=piuser:piuser .pi/extensions/routed-harness /home/piuser/.pi/agent/extensions/routed-harness

COPY --chown=piuser:piuser package*.json policy.yaml ./
COPY --chown=piuser:piuser models.json /home/piuser/.pi/agent/models.json

# Use this if the file is at <repo-root>/models.json:
COPY --chown=piuser:piuser models.json /home/piuser/.pi/agent/models.json
# Install any extension dependencies if package.json exists
RUN if [ -f package.json ]; then npm install --no-audit --no-fund; fi

# Verify pinned binaries on build
# RUN pi --version && harbor --version

CMD ["bash"]