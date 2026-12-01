// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { useQuery } from '@tanstack/vue-query';

import { TanstackKey } from '~/components/shared/types/tanstack';
import type {
  AgenticDataResponse,
  ResearchPapersData,
  GitHubEcosystemBreadthData,
  AgenticGlanceData,
  AgenticEnrichedProject,
} from '~~/types/report/agentic-ai-momentum.types';

const STALE_TIME = 1000 * 60 * 60; // 1 hour
const GC_TIME = 1000 * 60 * 60 * 24; // 24 hours

class AgenticAiMomentumApiService {
  fetchGlance() {
    return useQuery<AgenticGlanceData>({
      queryKey: [TanstackKey.AGENTIC_AI_GLANCE],
      queryFn: () => $fetch<AgenticGlanceData>('/api/report/agentic-ai-momentum/glance'),
      staleTime: STALE_TIME,
      gcTime: GC_TIME,
    });
  }

  fetchTbProjects() {
    return useQuery<AgenticEnrichedProject[]>({
      queryKey: [TanstackKey.AGENTIC_AI_TB_PROJECTS],
      queryFn: () => $fetch<AgenticEnrichedProject[]>('/api/report/agentic-ai-momentum/projects'),
      staleTime: STALE_TIME,
      gcTime: GC_TIME,
    });
  }

  fetchResearchPapers() {
    return useQuery<AgenticDataResponse<ResearchPapersData>>({
      queryKey: [TanstackKey.AGENTIC_AI_RESEARCH_PAPERS],
      // Bundled import keeps SSR off the network, so the render cannot depend on request headers.
      queryFn: async () =>
        (await import('~~/public/data/agentic-ai-momentum/research_papers_count.json'))
          .default as AgenticDataResponse<ResearchPapersData>,
      staleTime: STALE_TIME,
      gcTime: GC_TIME,
    });
  }

  fetchGitHubEcosystemBreadth() {
    return useQuery<AgenticDataResponse<GitHubEcosystemBreadthData>>({
      queryKey: [TanstackKey.AGENTIC_AI_GITHUB_BREADTH],
      queryFn: async () =>
        (await import('~~/public/data/agentic-ai-momentum/github_ecosystem_breadth.json'))
          .default as AgenticDataResponse<GitHubEcosystemBreadthData>,
      staleTime: STALE_TIME,
      gcTime: GC_TIME,
    });
  }
}

export const AGENTIC_AI_MOMENTUM_API_SERVICE = new AgenticAiMomentumApiService();
