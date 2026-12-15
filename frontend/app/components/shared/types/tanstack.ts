// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
export enum TanstackKey {
  COLLECTIONS = 'collections',
  COLLECTION = 'collection',
  COLLECTION_DISCOVERY = 'collection-discovery',
  MY_COLLECTIONS = 'my-collections',
  LIKED_COLLECTIONS = 'liked-collections',
  LIKE_COUNTS = 'like-counts',
  COLLECTION_PROJECTS = 'collection-projects',
  COLLECTION_METRICS = 'collection-metrics',
  COLLECTION_CONTRIBUTORS = 'collection-contributors',
  COLLECTION_POPULARITY = 'collection-popularity',
  COLLECTION_DEVELOPMENT = 'collection-development',
  CATEGORY_GROUPS = 'category-groups',
  PROJECTS = 'projects',
  PROJECT = 'project',
  PROJECT_COLLECTIONS = 'project-collections',
  REPOSITORY_COLLECTIONS = 'repository-collections',

  // Contributors
  ACTIVE_CONTRIBUTORS = 'active-contributors',
  ACTIVE_ORGANIZATIONS = 'active-organizations',
  CONTRIBUTOR_DEPENDENCY = 'contributor-dependency',
  CONTRIBUTORS_LEADERBOARD = 'contributors-leaderboard',
  GEOGRAPHICAL_DISTRIBUTION = 'geographical-distribution',
  ORGANIZATION_DEPENDENCY = 'organization-dependency',
  ORGANIZATIONS_LEADERBOARD = 'organizations-leaderboard',
  RETENTION = 'retention',

  // Development
  ACTIVE_DAYS = 'active-days',
  ACTIVITY_TYPES = 'activity-types',
  CODE_REVIEW_ENGAGEMENT = 'code-review-engagement',
  CONTRIBUTIONS_OUTSIDE_WORK_HOURS = 'contributions-outside-work-hours',
  ISSUES_RESOLUTION = 'issues-resolution',
  MEDIAN_TIME_TO_CLOSE = 'median-time-to-close',
  MEDIAN_TIME_TO_REVIEW = 'median-time-to-review',
  MERGE_LEAD_TIME = 'merge-lead-time',
  PATCHSETS_PER_REVIEW = 'patchsets-per-review',
  PULL_REQUESTS = 'pull-requests',
  REVIEW_EFFICIENCY = 'review-efficiency',
  REVIEW_TIME_BY_PULL_REQUEST_SIZE = 'review-time-by-pull-request-size',
  COMMIT_ACTIVITIES = 'commit-activities',

  // Popularity
  FORKS = 'forks',
  FORKS_CUMULATIVE = 'forks-cumulative',
  PACKAGE_DOWNLOADS = 'package-downloads',
  PACKAGES = 'packages',
  SEARCH_QUERIES = 'search-queries',
  STARS = 'stars',
  STARS_CUMULATIVE = 'stars-cumulative',
  MAILING_LISTS_MESSAGES = 'mailing-lists-messages',
  // Overview
  HEALTH_SCORE = 'health-score',
  HEALTH_SCORE_V2 = 'health-score-v2',
  HEALTH_SCORE_IMPACT_BREAKDOWN = 'health-score-impact-breakdown',
  HEALTH_SCORE_BREAKDOWN = 'health-score-breakdown',
  ASSOCIATED_ORGANIZATION = 'associated-organization',

  // Security
  SECURITY_ASSESSMENT = 'security-assessment',
  VULNERABILITIES = 'vulnerabilities',

  // Docs readiness
  DOCS_READINESS_SUMMARY = 'docs-readiness-summary',
  DOCS_READINESS_HISTORY = 'docs-readiness-history',
  DOCS_READINESS_CHECKS = 'docs-readiness-checks',
  DOCS_READINESS_CORRECTION_CONTEXT = 'docs-readiness-correction-context',

  // Community
  COMMUNITY_MENTIONS = 'community-mentions',

  // Open Source Index
  OSS_INDEX_GROUP = 'oss-index-group',
  OSS_INDEX_CATEGORY = 'oss-index-category',
  OSS_INDEX_COLLECTION = 'oss-index-collection',
  OSS_INDEX_PROJECTS = 'oss-index-projects',
  OSS_INDEX_COLLECTIONS_LIST = 'oss-index-collections-list',

  // Explore
  TOP_PROJECTS = 'explore-top-projects',

  // Leaderboards
  LEADERBOARD_INDEX = 'leaderboard-index',
  LEADERBOARD_DETAIL = 'leaderboard-detail',
  LEADERBOARD_DETAIL_SEARCH = 'leaderboard-detail-search',

  // Badges
  PROJECT_BADGES = 'project-badges',

  // Reports
  CNCF_GEO_TIMESERIES = 'cncf-geo-timeseries',
  CNCF_GEO_DISTRIBUTION = 'cncf-geo-distribution',
  CNCF_COUNTRY_SUMMARY = 'cncf-country-summary',
  CNCF_COUNTRY_TIMESERIES = 'cncf-country-timeseries',
  CNCF_COUNTRY_PROJECTS = 'cncf-country-projects',
  CNCF_COUNTRY_ORGANIZATIONS = 'cncf-country-organizations',
  CNCF_COUNTRY_COMPARISON = 'cncf-country-comparison',

  // AI Code Tracker
  AI_CODE_TRACKER = 'ai-code-tracker',

  // Agentic AI Momentum
  AGENTIC_AI_RESEARCH_PAPERS = 'agentic-ai-research-papers',
  AGENTIC_AI_GITHUB_BREADTH = 'agentic-ai-github-breadth',
  AGENTIC_AI_GLANCE = 'agentic-ai-glance',
  AGENTIC_AI_TB_PROJECTS = 'agentic-ai-tb-projects',

  // Health Score Coverage
  HEALTH_SCORE_COVERAGE_GLANCE = 'health-score-coverage-glance',

  // Organization Page
  ORGANIZATION_PAGE = 'organization-page',
  ORGANIZATION_PAGE_KPIS = 'organization-page-kpis',
  ORGANIZATION_PAGE_PROJECTS = 'organization-page-projects',
  ORGANIZATION_PAGE_ACTIVITY = 'organization-page-activity',
  ORGANIZATION_PAGE_CONTRIBUTORS_TIMESERIES = 'organization-page-contributors-timeseries',
  ORGANIZATION_PAGE_CONTRIBUTORS = 'organization-page-contributors',

  // Wrapped
  WRAPPED_PROJECT = 'wrapped-project',
  WRAPPED_ECOSYSTEM = 'wrapped-ecosystem',
  WRAPPED_FOUNDATION = 'wrapped-foundation',
  WRAPPED_FOUNDATIONS = 'wrapped-foundations',
  WRAPPED_EXCLUDED_PROJECTS = 'wrapped-excluded-projects',
}
