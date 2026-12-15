// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT

// GitHub Apps are automation, and CDP drops the [bot] suffix from app handles, so the
// avatar path is the surviving app signal: GitHub serves app avatars from /in/ paths.
const BOT_VALUE = /(?:^|[-_])bot(?:$|[-_])|\[bot\]$/i;

const isBotLike = (value: string) => BOT_VALUE.test(value.trim());

export interface BotContributorRow {
  name: string;
  logoUrl: string;
  githubHandleArray?: string[];
}

// A record carrying several handles stays ranked while any handle looks human, because
// merged members can carry an automation alt account next to the person's own handle.
export function isBotContributor(row: BotContributorRow): boolean {
  if (row.logoUrl.includes('avatars.githubusercontent.com/in/')) {
    return true;
  }
  const handles = row.githubHandleArray ?? [];
  if (handles.length > 0) {
    return handles.every(isBotLike);
  }
  return isBotLike(row.name);
}
