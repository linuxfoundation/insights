// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { mount } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';

import ShareActions from '../share-actions.vue';

vi.mock('~/components/uikit/toast/toast.service', () => ({
  default: () => ({ showToast: vi.fn() }),
}));

const title = 'Evil & co=1?x #frag&cc=a@b.c&url=https://evil.example';
const url = 'https://insights.linuxfoundation.org/collection/evil?x=1&y=2';

const openShare = (index: number) => {
  const open = vi.spyOn(window, 'open').mockReturnValue(null);
  const wrapper = mount(ShareActions, {
    props: { defaults: { url, title } },
    global: {
      stubs: { NuxtImg: true, LfxTooltip: { template: '<div class="tooltip"><slot /></div>' } },
    },
  });
  return {
    open,
    wrapper,
    click: () => wrapper.findAll('.cursor-pointer')[index]!.trigger('click'),
  };
};

afterEach(() => vi.restoreAllMocks());

describe('share-actions.vue', () => {
  it('keeps the title inside the Reddit title parameter', async () => {
    const { open, click } = openShare(2);
    await click();

    const link = new URL(open.mock.calls[0]![0] as string);
    expect([...link.searchParams.keys()]).toEqual(['title', 'url']);
    expect(link.searchParams.get('title')).toBe(`Explore ${title}`);
    expect(link.searchParams.get('url')).toBe(url);
    expect(link.hash).toBe('');
  });

  it('keeps the title inside the mail subject', async () => {
    const { open, wrapper } = openShare(0);
    await wrapper.find('.tooltip').trigger('click');

    const link = open.mock.calls[0]![0] as string;
    const params = new URLSearchParams(link.slice('mailto:?'.length));
    expect([...params.keys()]).toEqual(['subject', 'body']);
    expect(params.get('subject')).toBe(`Check this out: ${title}`);
    expect(params.get('body')).toBe(url);
    expect(link).not.toContain('#');
  });
});
