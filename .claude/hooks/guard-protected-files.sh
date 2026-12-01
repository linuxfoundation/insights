#!/usr/bin/env bash
# Copyright (c) 2025 The Linux Foundation and each contributor.
# SPDX-License-Identifier: MIT
#
# Guard hook: warns when editing protected infrastructure files.
# Used by Claude Code PreToolUse hook on Edit and Write operations.
# Exit code 0 = allow (with warning message printed to stderr).

set -euo pipefail

# Read tool input from stdin (JSON with tool_input.file_path field)
INPUT=$(cat)

# Extract file_path from nested tool_input (PreToolUse payload structure)
FILE_PATH=$(echo "$INPUT" | python3 -c "
import sys, json
try:
    d = json.load(sys.stdin)
    print(d.get('tool_input', {}).get('file_path', '') or d.get('file_path', ''))
except Exception:
    pass
" 2>/dev/null || true)

# If no file_path found, allow the operation
if [ -z "$FILE_PATH" ]; then
  exit 0
fi

# Normalize: strip leading ./ if present
FILE_PATH="${FILE_PATH#./}"

# Also handle absolute paths by stripping the repo root
REPO_ROOT=$(git rev-parse --show-toplevel 2>/dev/null || echo "")
if [ -n "$REPO_ROOT" ] && [[ "$FILE_PATH" == "$REPO_ROOT"/* ]]; then
  FILE_PATH="${FILE_PATH#$REPO_ROOT/}"
fi

# Helper: warn about a protected file (allows the edit to proceed)
warn() {
  local reason="$1"
  echo "" >&2
  echo "⚠ WARNING: This file is part of the project's core infrastructure." >&2
  echo "File: $FILE_PATH" >&2
  echo "Reason: $reason" >&2
  echo "Ensure this change is intentional and reviewed by a code owner." >&2
  echo "" >&2
  exit 0
}

# ── Nuxt & App Config ──────────────────────────────────────────
case "$FILE_PATH" in
  frontend/nuxt.config.ts)
    warn "Main Nuxt configuration — changes affect the entire application." ;;
  frontend/setup/modules.ts)
    warn "Nuxt modules registration — changes affect all installed modules." ;;
  frontend/setup/vite.ts)
    warn "Vite bundler config — changes affect build output and dev server." ;;
  frontend/setup/runtime-config.ts)
    warn "Runtime environment config — changes affect all environment variables exposed to the app." ;;
  frontend/setup/primevue.ts)
    warn "PrimeVue theming config — changes affect the entire UI component library." ;;
esac

# ── Server Infrastructure ──────────────────────────────────────
# Check jwt-auth.ts before the generic middleware glob so the specific reason is shown.
case "$FILE_PATH" in
  frontend/server/middleware/jwt-auth.ts)
    warn "JWT auth middleware — changes affect the API route authentication allowlist." ;;
esac

if [[ "$FILE_PATH" == frontend/server/middleware/* ]]; then
  warn "Server middleware — changes affect request processing for all API routes."
fi

# ── Auth & Plugins ─────────────────────────────────────────────
case "$FILE_PATH" in
  frontend/app/plugins/auth.client.ts)
    warn "Auth0 client plugin — changes affect authentication across the entire app." ;;
  frontend/app/plugins/vue-query.ts)
    warn "TanStack Query plugin — changes affect all data fetching and caching." ;;
esac

if [[ "$FILE_PATH" == frontend/server/plugins/* ]]; then
  warn "Server plugin — changes affect server startup and request lifecycle."
fi

# ── Database Migrations ────────────────────────────────────────
if [[ "$FILE_PATH" == database/migrations/* ]]; then
  warn "Flyway migration — append-only. Never modify an existing migration that has been applied."
fi

# ── Auth (API and frontend server) ─────────────────────────────
case "$FILE_PATH" in
  api/src/auth.ts)
    warn "Public API auth — changes affect Auth0 token verification on every public API route." ;;
  workers/api-gateway/src/exchange.ts)
    warn "PAT token exchange — changes affect how the gateway swaps a personal access token for an Auth0 access token." ;;
  frontend/server/api/auth/*|frontend/server/utils/auth-refresh.ts)
    warn "Frontend auth routes — changes affect sign-in, sign-out and session refresh." ;;
esac

# ── Data Deletion ──────────────────────────────────────────────
case "$FILE_PATH" in
  .github/workflows/production-cache-flush.yaml)
    warn "Production cache flush — deletes every production Redis key except auth:* revocations." ;;
  .github/workflows/production-cache-flush-partial.yaml)
    warn "Production cache flush — deletes production Redis keys for a project, collection or leaderboard." ;;
esac

# ── Production Config ──────────────────────────────────────────
case "$FILE_PATH" in
  .github/workflows/production-deploy.yaml|.github/workflows/public-api-deploy.yaml)
    warn "Production deploy workflow — changes affect how code reaches production." ;;
  init-submodules.sh)
    warn "Submodule init — decides which crowd.dev code every deploy builds against." ;;
  workers/api-gateway/wrangler.jsonc)
    warn "API gateway config — changes affect the production Cloudflare Worker and its binding to the API." ;;
esac

# ── Build & Config Files ───────────────────────────────────────
if [[ "$FILE_PATH" == .husky/* ]]; then
  warn "Git hooks — changes affect pre-commit validation for all contributors."
fi

case "$FILE_PATH" in
  .oxlintrc*)
    warn "Oxlint configuration — changes affect code quality rules for the project." ;;
  .oxfmtrc*)
    warn "Oxfmt configuration — changes affect code formatting standards." ;;
  AGENTS.md)
    warn "Project instructions — changes affect AI assistant behavior for all users." ;;
  .claude/settings.json)
    warn "Claude Code settings — changes affect permissions and hooks for all users." ;;
  scripts/add-license.js|scripts/add-license-all-files.js|scripts/check-license.js)
    warn "License script — changes affect license header compliance validation." ;;
  COPYRIGHT_HEADER.txt|COPYRIGHT_HEADER_vue.txt)
    warn "License header template — changes affect headers added to all new source files." ;;
esac

# ── Package Files ──────────────────────────────────────────────
if [[ "$FILE_PATH" == package.json ]] || [[ "$FILE_PATH" == frontend/package.json ]]; then
  warn "Package manifest — changes affect dependencies and scripts for the project."
fi
if [[ "$FILE_PATH" == pnpm-lock.yaml ]]; then
  warn "Lock file — changes affect resolved dependency versions for all contributors."
fi

# If none of the protected patterns matched, allow the operation
exit 0
