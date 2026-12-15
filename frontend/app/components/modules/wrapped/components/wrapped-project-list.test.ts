// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { mount } from '@vue/test-utils';
import { describe, expect, test, vi } from 'vitest';
import { defineComponent, h, ref } from 'vue';

import LfxWrappedProjectList from './wrapped-project-list.vue';

vi.mock('../services/wrapped.api.service', () => ({
  WRAPPED_API_SERVICE: { fetchWrappedExcludedProjects: () => ({ data: ref(['dpdk', 'ACT']) }) },
}));

const NuxtLink = defineComponent({
  props: { to: { type: String, required: true } },
  setup:
    (props, { slots }) =>
    () =>
      h('a', { href: props.to }, slots.default?.()),
});

vi.mock('vue', async (importOriginal) => ({
  ...(await importOriginal<typeof import('vue')>()),
  resolveComponent: () => NuxtLink,
}));

describe('wrapped-project-list.vue', () => {
  test('lists every project but links only those with a story', () => {
    const wrapper = mount(LfxWrappedProjectList, {
      props: {
        projects: [
          { slug: 'dpdk', name: 'DPDK', logoUrl: '', value: 10 },
          { slug: 'overture', name: 'Overture', logoUrl: '', value: 5 },
          { slug: 'k8s', name: 'Kubernetes', logoUrl: '', value: 3 },
          { slug: 'ACT', name: 'Automated Compliance Tooling (ACT)', logoUrl: '', value: 2 },
          { slug: 'act', name: 'Act', logoUrl: '', value: 1 },
        ],
        format: (project: { value: number }) => `${project.value}`,
      },
      global: { stubs: { LfxAvatar: true } },
    });

    expect(wrapper.text()).toContain('DPDK');
    expect(wrapper.text()).toContain('Overture');
    expect(wrapper.findAll('a').map((link) => link.attributes('href'))).toEqual([
      '/wrapped/k8s',
      '/wrapped/act',
    ]);
  });
});
