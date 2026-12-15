// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { shallowMount } from '@vue/test-utils';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import type { Ref } from 'vue';

import AboutSection from './about-section.vue';

const state = vi.hoisted(() => ({
  excluded: null as unknown as Ref<string[] | undefined>,
  excludedError: null as unknown as Ref<boolean>,
  project: null as unknown as Ref<{ isLF: boolean; slug: string; name: string } | null>,
  loading: null as unknown as Ref<boolean>,
}));

vi.mock('pinia', async (importOriginal) => ({
  ...(await importOriginal<typeof import('pinia')>()),
  storeToRefs: vi.fn((store) => store),
}));

vi.mock('~~/app/components/modules/project/store/project.store', async () => {
  const { ref: vueRef } = await import('vue');
  state.project = vueRef({ isLF: true, slug: 'k8s', name: 'Kubernetes' });
  state.loading = vueRef(false);
  return {
    useProjectStore: vi.fn(() => ({ isProjectLoading: state.loading, project: state.project })),
  };
});

vi.mock('~/components/modules/wrapped/services/wrapped.api.service', async () => {
  const { ref: vueRef } = await import('vue');
  state.excluded = vueRef<string[] | undefined>([]);
  state.excludedError = vueRef(false);
  return {
    WRAPPED_API_SERVICE: {
      fetchWrappedExcludedProjects: () => ({
        data: state.excluded,
        isError: state.excludedError,
        suspense: vi.fn(),
      }),
    },
  };
});

const wrappedWidgetExists = () =>
  shallowMount(AboutSection).findComponent({ name: 'LfxWrappedWidget' }).exists();

const tileExists = () =>
  shallowMount(AboutSection).findComponent({ name: 'LfxProjectDocsReadinessTile' }).exists();

describe('about-section.vue', () => {
  beforeEach(() => {
    state.project.value = { isLF: true, slug: 'k8s', name: 'Kubernetes' };
    state.loading.value = false;
    state.excluded.value = [];
    state.excludedError.value = false;
  });

  test('mounts the tile for an LF project', () => {
    expect(tileExists()).toBe(true);
  });

  test('does not mount the tile for a non-LF project', () => {
    state.project.value = { isLF: false, slug: 'k8s', name: 'Kubernetes' };
    expect(tileExists()).toBe(false);
  });

  test('does not mount the tile while the project is null', () => {
    state.project.value = null;
    expect(tileExists()).toBe(false);
  });

  test('does not mount the tile while the next project loads over a stale LF project', () => {
    state.loading.value = true;
    expect(tileExists()).toBe(false);
  });

  test('links to the Wrapped story of a project', () => {
    expect(wrappedWidgetExists()).toBe(true);
  });

  test('does not link to Wrapped for a project without a Wrapped story', () => {
    state.project.value = { isLF: true, slug: 'overture', name: 'Overture Maps Foundation' };
    expect(wrappedWidgetExists()).toBe(false);
  });

  test('hides the Wrapped card for a project in the fetched exclusion list', () => {
    state.project.value = { isLF: true, slug: 'cncf', name: 'CNCF' };
    state.excluded.value = ['cncf'];
    expect(wrappedWidgetExists()).toBe(false);
  });

  test('hides the Wrapped card while the exclusion list loads', () => {
    state.excluded.value = undefined;
    expect(wrappedWidgetExists()).toBe(false);
  });

  test('matches the exclusion list case-sensitively', () => {
    state.excluded.value = ['ACT'];
    state.project.value = { isLF: true, slug: 'act', name: 'Act' };
    expect(wrappedWidgetExists()).toBe(true);
    state.project.value = { isLF: true, slug: 'ACT', name: 'Automated Compliance Tooling (ACT)' };
    expect(wrappedWidgetExists()).toBe(false);
  });

  test('keeps the Wrapped card hidden when a refetch fails after the list loaded', () => {
    state.project.value = { isLF: true, slug: 'cncf', name: 'CNCF' };
    state.excluded.value = ['cncf'];
    state.excludedError.value = true;
    expect(wrappedWidgetExists()).toBe(false);
  });

  test('shows the Wrapped card when the list fails, unless statically excluded', () => {
    state.excluded.value = undefined;
    state.excludedError.value = true;
    expect(wrappedWidgetExists()).toBe(true);
    state.project.value = { isLF: true, slug: 'overture', name: 'Overture' };
    expect(wrappedWidgetExists()).toBe(false);
  });

  test('keeps the tile after the Data sources block', () => {
    const root = shallowMount(AboutSection).element;
    const last = root.lastElementChild as Element;
    expect(last.tagName.toLowerCase()).toContain('docs-readiness-tile');
  });
});
