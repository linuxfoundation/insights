#!/bin/bash
set -euo pipefail

# Usage: ./init-submodules.sh [--https]
# Checks out exactly the crowd.dev commit recorded in this repo's submodules/crowd.dev gitlink.
REPO_URL="git@github.com:linuxfoundation/crowd.dev.git"
if [ "${1:-}" = "--https" ]; then
  REPO_URL="https://github.com/linuxfoundation/crowd.dev.git"
fi

cd "$(git rev-parse --show-toplevel)"

PIN=$(git ls-files --stage -- submodules/crowd.dev | awk '$1 == "160000" { print $2 }')
if [ -z "$PIN" ]; then
  echo "submodules/crowd.dev has no pinned commit in the index" >&2
  exit 1
fi
echo "crowd.dev pin: $PIN"
COMMITTED=$(git rev-parse -q --verify HEAD:submodules/crowd.dev || true)
if [ "$COMMITTED" != "$PIN" ]; then
  echo "warning: staged pin $PIN differs from the committed pin ${COMMITTED:-none}" >&2
fi

rm -rf submodules/crowd.dev
mkdir -p submodules/crowd.dev
cd submodules/crowd.dev

git init -q
git remote add origin "$REPO_URL"

# enable sparse checkout and specify the folders
git sparse-checkout init --no-cone
git sparse-checkout set \
  /services/base.tsconfig.json \
  /services/libs/database \
  /services/libs/telemetry \
  /services/libs/snowflake \
  /services/libs/temporal \
  /services/libs/logging \
  /services/libs/opensearch \
  /services/libs/types \
  /services/libs/common \
  /services/libs/common_services \
  /services/libs/audit-logs \
  /services/libs/data-access-layer \
  /services/libs/integrations \
  /services/libs/nango \
  /services/libs/slack \
  /services/libs/questdb \
  /services/libs/queue \
  /services/libs/redis \
  /services/libs/test-kit \
  /services/archetypes

git fetch -q --depth 1 origin "$PIN"
git checkout -q --detach FETCH_HEAD

HEAD_SHA=$(git rev-parse HEAD)
if [ "$HEAD_SHA" != "$PIN" ]; then
  echo "crowd.dev checkout is $HEAD_SHA, expected pin $PIN" >&2
  exit 1
fi

# GitHub serves commits from forks through this URL too, so require the pin to be on upstream main.
git fetch -q --filter=tree:0 origin main
if ! git merge-base --is-ancestor "$PIN" FETCH_HEAD; then
  echo "crowd.dev pin $PIN is not on linuxfoundation/crowd.dev main" >&2
  exit 1
fi
echo "crowd.dev checked out at $HEAD_SHA"
