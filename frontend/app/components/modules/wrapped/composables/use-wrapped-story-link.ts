// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { isWrappedExcludedProject } from '~~/config/wrapped-excluded-projects';

import { WRAPPED_API_SERVICE } from '../services/wrapped.api.service';

// Links wait for the exclusion list, like the project page card; the static list covers an outage.
export function useWrappedStoryLink() {
  const { data, isError } = WRAPPED_API_SERVICE.fetchWrappedExcludedProjects();
  return (slug: string) =>
    !isWrappedExcludedProject(slug) && (data.value ? !data.value.includes(slug) : isError.value);
}
