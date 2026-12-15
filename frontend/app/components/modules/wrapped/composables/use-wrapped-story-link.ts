// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { isWrappedExcludedProject } from '~~/config/wrapped-excluded-projects';

import { WRAPPED_API_SERVICE } from '../services/wrapped.api.service';

// Whether a project's Wrapped story can be linked; excluded projects redirect to the discovery page.
export function useWrappedStoryLink() {
  const { data } = WRAPPED_API_SERVICE.fetchWrappedExcludedProjects();
  return (slug: string) => !isWrappedExcludedProject(slug) && !data.value?.includes(slug);
}
