// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { mount } from '@vue/test-utils';
import { describe, expect, test, vi } from 'vitest';
import { defineComponent, h, ref } from 'vue';

import LfxWrappedProjectList from './wrapped-project-list.vue';

const list = vi.hoisted(() => ({ data: undefined as unknown, isError: undefined as unknown }));

vi.mock('../services/wrapped.api.service', () => ({
  WRAPPED_API_SERVICE: { fetchWrappedExcludedProjects: () => list },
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

const projects = [
  { slug: 'dpdk', name: 'DPDK', logoUrl: '', value: 10, previousValue: 0 },
  { slug: 'overture', name: 'Overture', logoUrl: '', value: 5, previousValue: 0 },
  { slug: 'k8s', name: 'Kubernetes', logoUrl: '', value: 3, previousValue: 0 },
  {
    slug: 'ACT',
    name: 'Automated Compliance Tooling (ACT)',
    logoUrl: '',
    value: 2,
    previousValue: 0,
  },
  { slug: 'act', name: 'Act', logoUrl: '', value: 1, previousValue: 0 },
];

const render = () =>
  mount(LfxWrappedProjectList, {
    props: { projects, format: (project: { value: number }) => `${project.value}` },
    global: { stubs: { LfxAvatar: true } },
  });

const linkedHrefs = () =>
  render()
    .findAll('a')
    .map((link) => link.attributes('href'));

describe('wrapped-project-list.vue', () => {
  test('links no project while the exclusion list loads', () => {
    list.data = ref(undefined);
    list.isError = ref(false);
    expect(linkedHrefs()).toEqual([]);
  });

  test('falls back to the static list when the exclusion list fails', () => {
    list.data = ref(undefined);
    list.isError = ref(true);
    expect(linkedHrefs()).toEqual([
      '/wrapped/dpdk',
      '/wrapped/k8s',
      '/wrapped/ACT',
      '/wrapped/act',
    ]);
  });

  test('lists every project but links only those with a story', () => {
    list.data = ref(['dpdk', 'ACT']);
    list.isError = ref(false);
    expect(render().text()).toContain('DPDK');
    expect(linkedHrefs()).toEqual(['/wrapped/k8s', '/wrapped/act']);
  });
});
