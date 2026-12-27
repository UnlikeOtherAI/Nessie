import type { DeepTestClient, DeepTestFindingRow, DeepTestJob, DeepTestReportRow } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'

import {
  buildProjectMembersRoster,
  DeepTestServiceError,
  optionalDeepTestClient,
  resolveDeepTestContext,
  type DeepTestServiceDeps,
  type ResolvedDeepTestContext,
} from './deeptest-access.js'
import { normalizeTracks } from './deeptest-launch.js'
import {
  isStandingFinding,
  mapCoverage,
  mapFindingSummary,
  mapInvestigationToReview,
  mapJobToReview,
  mapReport,
  mapSeverity,
} from './deeptest-mapper.js'
import {
  loadFindingStandings,
  requireReviewProject,
  resolveTrackForInvestigationId,
  type ReviewProject,
} from './deeptest-review-project.js'
import { adoptMatchingInvestigations, syncReviewSnapshot } from './deeptest-review-sync.js'

export type ReviewRow = ReviewProject['deepTestReviews'][number]

/** A review's id outside the database: its job's, or its investigation's when it has no job. */
export const publicReviewId = (row: Pick<ReviewRow, 'investigationId' | 'jobId'>): string =>
  row.jobId ?? row.investigationId

/** The review asked for, or the latest one. */
export const pickReview = (project: ReviewProject, reviewId?: string): ReviewRow | null => {
  if (!reviewId) return project.deepTestReviews[0] ?? null
  const row = project.deepTestReviews.find((candidate) => publicReviewId(candidate) === reviewId)
  if (!row) throw new DeepTestServiceError(404, 'REVIEW_NOT_FOUND', 'Review not found in this project.')
  return row
}

/** Every finding of one review that DeepTest still stands by, worst first. */
export const loadReviewFindings = async (
  client: DeepTestClient,
  ctx: ResolvedDeepTestContext,
  row: ReviewRow,
): Promise<DeepTestFindingRow[]> => {
  const rows = row.jobId && client.listJobFindings
    ? await client.listJobFindings(ctx.deepTestCall, row.jobId)
    : await client.listFindings(ctx.deepTestCall, row.investigationId)
  return rows.filter(isStandingFinding)
}

type ReviewContents = {
  coverage: ReturnType<typeof mapCoverage>
  findings: DeepTestFindingRow[]
  reports: DeepTestReportRow[]
  rules: Map<string, string>
}

const loadContents = async (
  client: DeepTestClient,
  ctx: ResolvedDeepTestContext,
  row: ReviewRow,
  job: DeepTestJob | null,
): Promise<ReviewContents> => {
  const call = ctx.deepTestCall
  const investigations = job && job.tracks.length > 0
    ? job.tracks.map((track) => track.investigation_id)
    : [row.investigationId]
  const main = job?.tracks.find((track) => track.track === 'security')?.investigation_id
    ?? job?.tracks.find((track) => track.track === 'architecture')?.investigation_id
    ?? investigations[0]!
  const mainTrack = job?.tracks.find((track) => track.investigation_id === main)?.track
    ?? resolveTrackForInvestigationId([row], main)
  const jobReports = job?.tracks.flatMap((track) => track.reports) ?? []
  const [findings, reports, coverage, requirements] = await Promise.all([
    loadReviewFindings(client, ctx, row),
    job && client.listJobReports
      ? client.listJobReports(call, job.id).catch(() => jobReports)
      : !job && client.listInvestigationReports
        ? client.listInvestigationReports(call, row.investigationId).catch(() => [])
        : Promise.resolve(jobReports),
    client.getCoverage(call, main).catch(() => null),
    // Each track checks its own rules; the files they read are the same ones.
    Promise.all(investigations.map((id) => client.listRequirements(call, id).catch(() => []))),
  ])
  const allRules = requirements.flat()
  return {
    findings,
    reports,
    coverage: mapCoverage(coverage, allRules, mainTrack !== 'architecture'),
    rules: new Map(allRules.map((rule) => [rule.key, rule.title || rule.key])),
  }
}

export const getReviewProjectDetail = async (
  deps: DeepTestServiceDeps,
  actorContext: AuthorizedActionContext,
  requestId: string,
  projectId: string,
  reviewId?: string,
) => {
  const ctx = await resolveDeepTestContext(deps, actorContext, requestId)
  const project = await requireReviewProject(deps, ctx, projectId)
  const repository = project.deepTestRepository
  const client = optionalDeepTestClient(deps)
  // Only a security project takes in reviews started elsewhere: they may be security reviews,
  // which an ordinary project must never show.
  if (project.isSecurityProject) await adoptMatchingInvestigations(deps, ctx, [project])
  const chosen = pickReview(project, reviewId)

  let contents: ReviewContents | null = null
  const reviews = await Promise.all(
    project.deepTestReviews.map(async (row) => {
      const fallback = {
        id: publicReviewId(row),
        jobId: row.jobId ?? null,
        tracks: normalizeTracks(row.tracks),
        branch: row.branch,
        commit: row.commit,
        startedAt: row.startedAt.toISOString(),
        finishedAt: row.finishedAt?.toISOString() ?? null,
        state: row.state,
      }
      const stored = () => mapInvestigationToReview({ id: row.investigationId, status: row.state }, fallback, 0)
      if (!client) return stored()
      try {
        if (row.jobId && client.getJob) {
          const job = await client.getJob(ctx.deepTestCall, row.jobId)
          await syncReviewSnapshot(deps, row.id, row, job)
          if (row === chosen) contents = await loadContents(client, ctx, row, job)
          return mapJobToReview(job, fallback)
        }
        const investigation = await client.getInvestigation(ctx.deepTestCall, row.investigationId)
        await syncReviewSnapshot(deps, row.id, row, investigation)
        if (row === chosen) contents = await loadContents(client, ctx, row, null)
        return mapInvestigationToReview(
          investigation, fallback, row === chosen ? (contents as ReviewContents | null)?.findings.length ?? 0 : 0,
        )
      } catch {
        return stored()
      }
    }),
  )

  const { coverage, findings: rows, reports, rules } = (contents as ReviewContents | null)
    ?? { coverage: null, findings: [], reports: [], rules: new Map<string, string>() }
  const standingOf = await loadFindingStandings(deps, ctx, project)
  const open = { critical: 0, high: 0, medium: 0, low: 0 }
  const findings = rows.map((row) => {
    const standing = standingOf(row)
    if (standing.decision !== 'ignored') open[mapSeverity(row.severity)] += 1
    return mapFindingSummary(row, {
      rules,
      standing,
      track: row.track ?? resolveTrackForInvestigationId(project.deepTestReviews, row.investigation_id),
    })
  })
  // Who has proved their identity matters only where that decides who gets in.
  const members = project.isSecurityProject ? await buildProjectMembersRoster(deps, ctx, [project]) : []
  return {
    project: {
      id: project.id,
      name: project.name,
      security: project.isSecurityProject,
      canEdit: project.canEdit,
      open,
      repository: repository
        ? {
            host: repository.repositoryHost as 'git' | 'github' | 'gitlab',
            label: repository.repositoryLabel,
            branch: repository.branch,
            hasToken: repository.encryptedGitToken !== null,
          }
        : null,
      defaultTracks: repository ? normalizeTracks(repository.defaultTracks) : ['architecture' as const],
      decepticonTarget: repository?.decepticonTarget ?? null,
      review: reviews[0] ?? null,
    },
    reviewId: chosen ? publicReviewId(chosen) : null,
    reviews,
    findings,
    coverage,
    reports: reports.map(mapReport),
    // Only the latest review is streamed; an older one has nothing left to say.
    liveWsPath: chosen && chosen === project.deepTestReviews[0] ? `/api/v1/integrations/deeptest/projects/${project.id}/ws` : null,
    memberCount: members.length,
    members,
  }
}
