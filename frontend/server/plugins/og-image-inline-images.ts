// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import type { NitroApp } from 'nitropack';

interface VNode {
  type?: string;
  props?: { src?: string; children?: unknown };
}

// Satori fetches non-data img srcs itself and throws on a missing src, so render an empty box instead.
export function dropUninlinedImages(node: unknown): void {
  if (Array.isArray(node)) {
    node.forEach(dropUninlinedImages);
    return;
  }
  if (!node || typeof node !== 'object') return;
  const { type, props } = node as VNode;
  if (!props) return;
  if (type === 'img' && !props.src?.startsWith('data:')) {
    (node as VNode).type = 'div';
    delete props.src;
  }
  dropUninlinedImages(props.children);
}

export default defineNitroPlugin((nitroApp: NitroApp) => {
  const hooks = nitroApp.hooks as unknown as {
    hook: (name: string, fn: (vnodes: unknown) => void) => void;
  };
  hooks.hook('nuxt-og-image:satori:vnodes', dropUninlinedImages);
});
