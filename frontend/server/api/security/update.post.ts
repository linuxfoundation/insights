// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { WorkflowExecutionAlreadyStartedError } from '@temporalio/client';

import { fetchFromTinybird } from '~~/server/data/tinybird/tinybird';
import { isGithubRepoUrl } from '~~/server/utils/security-repo';
import {
  getTemporalClient,
  SECURITY_BEST_PRACTICES_TASK_QUEUE,
  UPSERT_OSPS_BASELINE_WORKFLOW,
  type IUpsertOSPSBaselineSecurityInsightsParams,
} from '~~/server/utils/temporal';
import { claimWorkflowTrigger } from '~~/server/utils/workflow-trigger-quota';
import type { ProjectTinybird } from '~~/types/project';

interface SecurityUpdateRequest {
  slug: string;
  repoUrl: string;
}

interface SecurityUpdateResponse {
  success: boolean;
  workflowId: string;
  message: string;
}

/**
 * API Endpoint: POST /api/security/update
 * Description: Triggers a security assessment update for a specific repository
 *
 * Request Body:
 * - slug (string, required): The project slug
 * - repoUrl (string, required): The repository URL to run the security assessment on
 *
 * Response:
 * - success (boolean): Whether the workflow was successfully started
 * - workflowId (string): The Temporal workflow ID
 * - message (string): Success or error message
 */
export default defineEventHandler(async (event): Promise<SecurityUpdateResponse | Error> => {
  const config = useRuntimeConfig();
  const body: SecurityUpdateRequest = await readBody(event);

  // Validate request body
  if (typeof body?.slug !== 'string' || !body.slug) {
    throw createError({
      statusCode: 400,
      statusMessage: 'Missing required field: slug is required',
    });
  }

  if (typeof body.repoUrl !== 'string' || !body.repoUrl) {
    throw createError({
      statusCode: 400,
      statusMessage: 'Missing required field: repoUrl is required',
    });
  }

  // Use server-side configured token
  const token = config.securityGithubToken;
  if (!token) {
    throw createError({
      statusCode: 500,
      statusMessage: 'Security GitHub token is not configured on the server',
    });
  }

  const { slug } = body;
  // Sanitize repoUrl for use in workflowId (replace non-alphanumeric chars with dashes).
  // Computed before the try so it's available to the catch block's error log.
  const sanitizedRepo = body.repoUrl.replace(/[^a-zA-Z0-9]/g, '-').replace(/-+/g, '-');
  const workflowId = `security-update-${slug}-${sanitizedRepo}`;

  try {
    // Fetch project details to get the project ID
    const projectRes = await fetchFromTinybird<ProjectTinybird[]>('/v0/pipes/projects_list.json', {
      slug,
      details: false,
    });

    if (!projectRes.data || projectRes.data.length === 0) {
      throw createError({ statusCode: 404, statusMessage: 'Project not found' });
    }

    const project = projectRes.data[0];

    // Validate that the repository belongs to this project
    if (!project.repositories.includes(body.repoUrl)) {
      throw createError({
        statusCode: 400,
        statusMessage: 'Repository does not belong to this project',
      });
    }

    if (!isGithubRepoUrl(body.repoUrl) || project.excludedRepositories?.includes(body.repoUrl)) {
      throw createError({
        statusCode: 400,
        statusMessage: 'Security assessment is only available for included GitHub repositories',
      });
    }

    const releaseTrigger = await claimWorkflowTrigger(event, workflowId);

    const workflowParams: IUpsertOSPSBaselineSecurityInsightsParams = {
      insightsProjectId: project.id,
      insightsProjectSlug: slug,
      repoUrl: body.repoUrl,
      token,
    };

    // Use static workflowId per repo so concurrent triggers for the same repo collide.
    // workflowIdConflictPolicy: 'FAIL' rejects only when a workflow with this ID is currently
    // running; once the previous run has closed, the ID can be reused for a fresh update.
    try {
      const client = await getTemporalClient();
      await client.workflow.start(UPSERT_OSPS_BASELINE_WORKFLOW, {
        taskQueue: SECURITY_BEST_PRACTICES_TASK_QUEUE,
        workflowId,
        workflowIdReusePolicy: 'ALLOW_DUPLICATE',
        workflowIdConflictPolicy: 'FAIL',
        args: [workflowParams],
      });
    } catch (err) {
      await releaseTrigger();
      throw err;
    }

    return {
      success: true,
      workflowId,
      message: 'Security assessment update has been triggered successfully',
    };
  } catch (err) {
    // Handle case where workflow is already running for this project
    if (err instanceof WorkflowExecutionAlreadyStartedError) {
      throw createError({
        statusCode: 429,
        statusMessage:
          'A security update is already in progress for this project. Please try again later.',
      });
    }

    // Re-throw errors already thrown above (404 project not found, 400 repo mismatch) instead
    // of masking them as a generic 500 below.
    if (err && typeof err === 'object' && 'statusCode' in err) {
      throw err;
    }

    console.error(`Error triggering security update (workflowId: ${workflowId}):`, err);
    throw createError({
      statusCode: 500,
      statusMessage: 'Failed to trigger security update',
    });
  }
});
