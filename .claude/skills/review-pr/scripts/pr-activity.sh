#!/usr/bin/env bash
# Copyright (c) 2025 The Linux Foundation and each contributor.
# SPDX-License-Identifier: MIT
#
# Read-only fetch of a PR's inline comments, reviews or commits in the current repo.
# Usage: pr-activity.sh <comments|reviews|commits> <PR number>
set -euo pipefail

if [ "$#" -ne 2 ]; then
  echo "usage: $0 <comments|reviews|commits> <PR number>" >&2
  exit 2
fi

case "$1" in
  comments | reviews | commits) ;;
  *)
    echo "resource must be comments, reviews or commits" >&2
    exit 2
    ;;
esac

if ! [[ "$2" =~ ^[1-9][0-9]*$ ]]; then
  echo "PR number must be a positive integer" >&2
  exit 2
fi

exec gh api --method GET "repos/{owner}/{repo}/pulls/$2/$1" --paginate
