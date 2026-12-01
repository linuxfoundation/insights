// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import DOMPurify from 'isomorphic-dompurify';

// Mention bodies are scraped third-party HTML, so keep text formatting and drop every attribute.
const MENTION_BODY_PROFILE = {
  ALLOWED_TAGS: ['p', 'br', 'b', 'strong', 'i', 'em', 'code'],
  ALLOWED_ATTR: [],
};

// Truncates before sanitizing so the v-html string is always complete sanitizer output.
export const renderMentionBody = (body: string | null | undefined, maxLength: number): string => {
  if (!body) return '';
  const truncated = body.length <= maxLength ? body : `${body.substring(0, maxLength)}...`;
  return DOMPurify.sanitize(truncated, MENTION_BODY_PROFILE);
};
