import type { DeepTestReviewTrack } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'

import {
  DeepTestServiceError,
  requireDeepTestClient,
  resolveDeepTestContext,
  type DeepTestServiceDeps,
} from './deeptest-access.js'
import { mapJobToReview, mapReport } from './deeptest-mapper.js'
import { pickReview } from './deeptest-review-detail.js'
import { requireReviewProject } from './deeptest-review-project.js'
import { collectOwnedInvestigationIds } from './deeptest-review-sync.js'

export const listProjectReports = async (
  deps: DeepTestServiceDeps,
  actorContext: AuthorizedActionContext,
  requestId: string,
  projectId: string,
  { reviewId, track }: { reviewId?: string; track?: DeepTestReviewTrack } = {},
) => {
  const ctx = await resolveDeepTestContext(deps, actorContext, requestId)
  const project = await requireReviewProject(deps, ctx, projectId)
  const client = requireDeepTestClient(deps)
  const review = pickReview(project, reviewId)
  if (!review) return []
  if (review.jobId && client.listJobReports) {
    const rows = await client.listJobReports(ctx.deepTestCall, review.jobId, track ? { track } : undefined)
    return rows.map(mapReport)
  }
  if (client.listInvestigationReports) {
    const rows = await client.listInvestigationReports(ctx.deepTestCall, review.investigationId)
    return rows.map(mapReport)
  }
  return []
}

export const requestProjectReport = async (
  deps: DeepTestServiceDeps,
  actorContext: AuthorizedActionContext,
  requestId: string,
  projectId: string,
  { reviewId, ...input }: { format: 'html' | 'json' | 'markdown' | 'pdf'; reviewId?: string; track?: DeepTestReviewTrack },
) => {
  const ctx = await resolveDeepTestContext(deps, actorContext, requestId)
  const project = await requireReviewProject(deps, ctx, projectId)
  const client = requireDeepTestClient(deps)
  const review = pickReview(project, reviewId)
  if (!review) {
    throw new DeepTestServiceError(409, 'NO_ACTIVE_REVIEW', 'Start a review before requesting reports.')
  }
  if (review.jobId && client.requestJobReports) {
    const res = await client.requestJobReports(ctx.deepTestCall, review.jobId, input)
    return res.reports.map(mapReport)
  }
  if (client.requestInvestigationReport) {
    const rep = await client.requestInvestigationReport(ctx.deepTestCall, review.investigationId, {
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

export const readProjectReport = async (
  deps: DeepTestServiceDeps,
  actorContext: AuthorizedActionContext,
  requestId: string,
  projectId: string,
  reportId: string,
  mode: 'content' | 'download',
  reviewId?: string,
) => {
  const ctx = await resolveDeepTestContext(deps, actorContext, requestId)
  const project = await requireReviewProject(deps, ctx, projectId)
  const client = requireDeepTestClient(deps)
  const review = pickReview(project, reviewId)
  const projectReports = review
    ? review.jobId && client.listJobReports
      ? await client.listJobReports(ctx.deepTestCall, review.jobId)
      : client.listInvestigationReports
        ? await client.listInvestigationReports(ctx.deepTestCall, review.investigationId)
        : []
    : []
  const ownedIds = collectOwnedInvestigationIds(project.deepTestReviews)
  const matched = projectReports.find((r) => r.id === reportId && ownedIds.has(r.investigation_id))
  if (!matched) {
    throw new DeepTestServiceError(404, 'REPORT_NOT_FOUND', 'Report not found in this project.')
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

export const controlProjectReview = async (
  deps: DeepTestServiceDeps,
  actorContext: AuthorizedActionContext,
  requestId: string,
  projectId: string,
  input: {
    action: 'pause' | 'resume' | 'cancel' | 'retry-blocked'
    track?: DeepTestReviewTrack
    reason?: string
    reviewId?: string
  },
) => {
  const ctx = await resolveDeepTestContext(deps, actorContext, requestId)
  const project = await requireReviewProject(deps, ctx, projectId, 'change')
  const client = requireDeepTestClient(deps)
  const review = pickReview(project, input.reviewId)
  if (!review?.jobId || !client.controlJob) {
    throw new DeepTestServiceError(409, 'JOB_CONTROL_UNAVAILABLE', 'No controllable multi-track review job found.')
  }
  const job = await client.controlJob(ctx.deepTestCall, review.jobId, input.action, {
    ...(input.track ? { track: input.track } : {}),
    ...(input.reason ? { reason: input.reason } : {}),
  })
  return mapJobToReview(job, {
    id: review.jobId,
    branch: review.branch,
    commit: review.commit,
    startedAt: review.startedAt.toISOString(),
    finishedAt: review.finishedAt?.toISOString() ?? null,
    state: review.state,
  })
}
