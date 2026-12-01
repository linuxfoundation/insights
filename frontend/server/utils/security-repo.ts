// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT

// The OSPS scanner only knows owner/repo and always scans github.com, so anything else is rejected.
export function isGithubRepoUrl(repoUrl: string): boolean {
  let url: URL;
  try {
    url = new URL(repoUrl);
  } catch {
    return false;
  }

  return (
    url.protocol === 'https:' &&
    url.hostname === 'github.com' &&
    !url.port &&
    !url.username &&
    !url.password &&
    !url.search &&
    !url.hash &&
    /^\/[^/]+\/[^/]+$/.test(url.pathname)
  );
}
