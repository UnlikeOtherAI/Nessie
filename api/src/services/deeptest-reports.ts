import type { DeepTestReviewTrack } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'

import {
  DeepTestServiceError,
  requireDeepTestClient,
  resolveDeepTestContext,
  type DeepTestServiceDeps,
} from './deeptest-access.js'
import { mapJobToReview, mapReport } from './deeptest-mapper.js'
import {
  collectOwnedInvestigationIds,
  requireAuthorizedSecurityProject,
} from './deeptest-projects.js'

export const listSecurityProjectReports = async (
  deps: DeepTestServiceDeps,
  actorContext: AuthorizedActionContext,
  requestId: string,
  projectId: string,
  track?: DeepTestReviewTrack,
) => {
  const ctx = await resolveDeepTestContext(deps, actorContext, requestId)
  const project = await requireAuthorizedSecurityProject(deps, ctx, projectId)
  const client = requireDeepTestClient(deps)
  const latest = project.securityProjectReviews[0]
  if (!latest) return []
  if (latest.jobId && client.listJobReports) {
    const rows = await client.listJobReports(ctx.deepTestCall, latest.jobId, track ? { track } : undefined)
    return rows.map(mapReport)
  }
  if (client.listInvestigationReports) {
    const rows = await client.listInvestigationReports(ctx.deepTestCall, latest.investigationId)
    return rows.map(mapReport)
  }
  return []
}

export const requestSecurityProjectReport = async (
  deps: DeepTestServiceDeps,
  actorContext: AuthorizedActionContext,
  requestId: string,
  projectId: string,
  input: { format: 'html' | 'json' | 'markdown' | 'pdf'; track?: DeepTestReviewTrack },
) => {
  const ctx = await resolveDeepTestContext(deps, actorContext, requestId)
  const project = await requireAuthorizedSecurityProject(deps, ctx, projectId)
  const client = requireDeepTestClient(deps)
  const latest = project.securityProjectReviews[0]
  if (!latest) {
    throw new DeepTestServiceError(409, 'NO_ACTIVE_REVIEW', 'Start a review before requesting reports.')
  }
  if (latest.jobId && client.requestJobReports) {
    const res = await client.requestJobReports(ctx.deepTestCall, latest.jobId, input)
    return res.reports.map(mapReport)
  }
  if (client.requestInvestigationReport) {
    const rep = await client.requestInvestigationReport(ctx.deepTestCall, latest.investigationId, {
      format: input.format,
    })
    return [mapReport(rep)]
  }
  throw new DeepTestServiceError(
    503,
    'REPORTS_UNAVAILABLE',
    'DeepTest report generation is not supported by this client.',
  )
}

export const readSecurityProjectReport = async (
  deps: DeepTestServiceDeps,
  actorContext: AuthorizedActionContext,
  requestId: string,
  projectId: string,
  reportId: string,
  mode: 'content' | 'download',
) => {
  const ctx = await resolveDeepTestContext(deps, actorContext, requestId)
  const project = await requireAuthorizedSecurityProject(deps, ctx, projectId)
  const client = requireDeepTestClient(deps)
  const latest = project.securityProjectReviews[0]
  const projectReports = latest
    ? latest.jobId && client.listJobReports
      ? await client.listJobReports(ctx.deepTestCall, latest.jobId)
      : client.listInvestigationReports
        ? await client.listInvestigationReports(ctx.deepTestCall, latest.investigationId)
        : []
    : []
  const ownedIds = collectOwnedInvestigationIds(project.securityProjectReviews)
  const matched = projectReports.find((r) => r.id === reportId && ownedIds.has(r.investigation_id))
  if (!matched) {
    throw new DeepTestServiceError(404, 'REPORT_NOT_FOUND', 'Report not found in this security project.')
  }
  const fn = mode === 'download' ? client.downloadReport : client.getReportContent
  if (!fn) {
    throw new DeepTestServiceError(
      503,
      'REPORTS_UNAVAILABLE',
      'DeepTest report retrieval is not supported by this client.',
    )
  }
  return fn(ctx.deepTestCall, reportId)
}

export const controlSecurityProjectReview = async (
  deps: DeepTestServiceDeps,
  actorContext: AuthorizedActionContext,
  requestId: string,
  projectId: string,
  input: {
    action: 'pause' | 'resume' | 'cancel' | 'retry-blocked'
    track?: DeepTestReviewTrack
    reason?: string
  },
) => {
  const ctx = await resolveDeepTestContext(deps, actorContext, requestId)
  const project = await requireAuthorizedSecurityProject(deps, ctx, projectId)
  const client = requireDeepTestClient(deps)
  const latest = project.securityProjectReviews[0]
  if (!latest?.jobId || !client.controlJob) {
    throw new DeepTestServiceError(409, 'JOB_CONTROL_UNAVAILABLE', 'No controllable multi-track review job found.')
  }
  const job = await client.controlJob(ctx.deepTestCall, latest.jobId, input.action, {
    ...(input.track ? { track: input.track } : {}),
    ...(input.reason ? { reason: input.reason } : {}),
  })
  return mapJobToReview(job, {
    id: latest.jobId,
    branch: latest.branch,
    commit: latest.commit,
    startedAt: latest.startedAt.toISOString(),
    finishedAt: latest.finishedAt?.toISOString() ?? null,
    state: latest.state,
  })
}
