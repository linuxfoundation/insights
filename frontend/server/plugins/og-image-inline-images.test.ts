// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { describe, expect, it, vi } from 'vitest';

vi.stubGlobal('defineNitroPlugin', (plugin: unknown) => plugin);

const { dropUninlinedImages } = await import('./og-image-inline-images');

describe('dropUninlinedImages', () => {
  it('keeps inlined images and turns any other img into an empty div', () => {
    const tree = {
      type: 'div',
      props: {
        children: [
          { type: 'img', props: { src: 'data:image/png;base64,AAAA' } },
          { type: 'img', props: { src: 'http://localhost:3000/api/image-proxy?url=x' } },
          {
            type: 'div',
            props: { children: { type: 'img', props: { src: 'https://cdn.example.org/a.png' } } },
          },
          'text',
        ],
      },
    };

    dropUninlinedImages(tree);

    const [inlined, relative, wrapper] = tree.props.children as Array<{
      type: string;
      props: { src?: string; children?: { type: string; props: { src?: string } } };
    }>;
    expect(inlined).toEqual({ type: 'img', props: { src: 'data:image/png;base64,AAAA' } });
    expect(relative).toEqual({ type: 'div', props: {} });
    expect(wrapper!.props.children).toEqual({ type: 'div', props: {} });
  });
});
