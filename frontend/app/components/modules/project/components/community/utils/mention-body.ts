// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import DOMPurify from 'isomorphic-dompurify';

// Mention bodies are scraped third-party HTML, so keep text formatting and drop every attribute.
const MENTION_BODY_PROFILE = {
  ALLOWED_TAGS: ['p', 'br', 'b', 'strong', 'i', 'em', 'code'],
  ALLOWED_ATTR: [],
  ALLOW_DATA_ATTR: false,
  ALLOW_ARIA_ATTR: false,
};

const TEXT_NODE = 3;

// Cuts visible text to the budget inside the sanitized DOM and marks the cut with "...".
const truncateText = (root: Node, maxLength: number) => {
  let budget = maxLength;
  let lastKept: Node | null = null;
  let marked = false;
  const walk = (node: Node) => {
    for (const child of Array.from(node.childNodes)) {
      if (budget <= 0) {
        if (!marked && lastKept) lastKept.textContent += '...';
        marked = true;
        child.remove();
      } else if (child.nodeType === TEXT_NODE) {
        const chars = Array.from(child.textContent ?? '');
        if (chars.length > budget) {
          child.textContent = `${chars.slice(0, budget).join('')}...`;
          marked = true;
        }
        budget -= chars.length;
        lastKept = child;
      } else {
        walk(child);
      }
    }
  };
  walk(root);
};

export const renderMentionBody = (body: string | null | undefined, maxLength: number): string => {
  if (!body) return '';
  const root = DOMPurify.sanitize(body, {
    ...MENTION_BODY_PROFILE,
    RETURN_DOM: true,
  }) as HTMLElement;
  truncateText(root, maxLength);
  return root.innerHTML;
};
