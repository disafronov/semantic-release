FROM ghcr.io/astral-sh/uv:0.14.0 AS uv

FROM node:26.15.1-slim

COPY --from=uv /uv /uvx /usr/local/bin/

ARG DEBIAN_FRONTEND=noninteractive

RUN apt-get update -y && \
    apt-get install -y --no-install-recommends \
      git-core \
      openssh-client \
      ca-certificates && \
    apt-get clean && rm -rf /var/lib/apt/lists/* && \
    ssh -V

ARG NODE_ENV=production
ENV NODE_ENV=$NODE_ENV

# uv needs a writable cache when the container runs as a non-root UID.
ENV UV_CACHE_DIR=/tmp/uv-cache \
    UV_PYTHON_INSTALL_DIR=/tmp/uv-python

# Attribute automated release commits and tags to GitHub Actions.
ENV GIT_AUTHOR_NAME="github-actions[bot]" \
    GIT_AUTHOR_EMAIL="41898282+github-actions[bot]@users.noreply.github.com" \
    GIT_COMMITTER_NAME="github-actions[bot]" \
    GIT_COMMITTER_EMAIL="41898282+github-actions[bot]@users.noreply.github.com"

# Set working directory
WORKDIR /opt/semantic-release

# Copy package files
COPY package*.json ./

# Install dependencies locally
RUN npm ci && \
    npm cache clean --force

# Add node_modules/.bin to PATH
ENV PATH="/opt/semantic-release/node_modules/.bin:${PATH}" \
    NODE_PATH="/opt/semantic-release/node_modules"

# Add release policy and entrypoint
COPY debian-changelog.cjs fallback-config.cjs maintenance-policy.cjs fallback-runner.mjs detect-release-config.mjs validation-worker.mjs ./
ENTRYPOINT ["node", "/opt/semantic-release/fallback-runner.mjs"]
