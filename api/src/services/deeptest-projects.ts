import { projectInTeamWhere } from '@nessie/db'
import type { DeepTestReviewTrack } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { createProjectInTransaction } from '@nessie/team-admin'

import {
  buildProjectMembersRoster,
  DeepTestServiceError,
  loadContractAndAccess,
  loadWaitingProjects,
  optionalDeepTestClient,
  resolveDeepTestContext,
  resolveVerifiedSelectedTeamUsers,
  type DeepTestServiceDeps,
  type ResolvedDeepTestContext,
} from './deeptest-access.js'
import {
  encryptGitToken,
  normalizeTracks,
  triggerReviewJob,
  type ReviewLaunchOptions,
} from './deeptest-launch.js'
import {
  isStandingFinding,
  mapInvestigationToReview,
  mapJobToReview,
  mapSeverity,
  reviewWillRun,
} from './deeptest-mapper.js'
import {
  adoptMatchingInvestigations,
  canonicalRepoUrl,
  syncReviewSnapshot,
} from './deeptest-review-sync.js'

export const listSecurityProjects = async (
  deps: DeepTestServiceDeps,
  actorContext: AuthorizedActionContext,
  requestId: string,
) => {
  if (!deps.uoaCompliance) {
    return { locked: false, projects: [], waiting: [], people: [] }
  }
  let ctx: ResolvedDeepTestContext
  try {
    ctx = await resolveDeepTestContext(deps, actorContext, requestId)
  } catch (error) {
    if (
      error instanceof DeepTestServiceError
      && (error.code === 'DEEPTEST_UOA_REQUIRED' || error.code === 'DEEPTEST_SIGN_IN_REQUIRED')
    ) {
      return { locked: false, projects: [], waiting: [], people: [] }
    }
    throw error
  }
  const { contract, hasAccess } = await loadContractAndAccess(deps, ctx)
  const waiting = await loadWaitingProjects(deps.prisma, ctx)
  if (!hasAccess) {
    return { locked: contract.viewer_kyc.state !== 'verified', projects: [], waiting, people: [] }
  }

  const rows = await deps.prisma.project.findMany({
    where: {
      organizationId: ctx.organizationId,
      teamId: ctx.teamId,
      isSecurityProject: true,
      deletedAt: null,
      archivedAt: null,
      members: { some: { userId: ctx.userId } },
    },
    include: {
      deepTestRepository: true,
      deepTestReviews: { orderBy: { startedAt: 'desc' }, take: 1 },
      members: {
        include: {
          user: { select: { id: true, displayName: true, email: true, uoaSub: true } },
        },
      },
    },
    orderBy: { createdAt: 'desc' },
  })

  const client = optionalDeepTestClient(deps)
  await adoptMatchingInvestigations(deps, ctx, rows)
  const projects = await Promise.all(
    rows
      .filter((row) => Boolean(row.deepTestRepository))
      .map(async (row) => {
        const sp = row.deepTestRepository!
        const latest = row.deepTestReviews[0] ?? null
        const open = { critical: 0, high: 0, medium: 0, low: 0 }
        const tracks = normalizeTracks(latest?.tracks ?? sp.defaultTracks)
        const fallback = latest
          ? {
              id: latest.jobId ?? latest.investigationId,
              jobId: latest.jobId ?? null,
              tracks,
              branch: latest.branch,
              commit: latest.commit,
              startedAt: latest.startedAt.toISOString(),
              finishedAt: latest.finishedAt?.toISOString() ?? null,
              state: latest.state,
            }
          : null
        let review = fallback
          ? mapInvestigationToReview({ id: latest!.investigationId, status: fallback.state }, fallback, 0)
          : null
        if (client && latest && fallback) {
          try {
            if (latest.jobId && client.getJob) {
              const job = await client.getJob(ctx.deepTestCall, latest.jobId)
              await syncReviewSnapshot(deps, latest.id, latest, job)
              for (const [sev, count] of Object.entries(job.findings_by_severity)) {
                open[mapSeverity(sev)] += count
              }
              review = mapJobToReview(job, fallback)
            } else {
              const [inv, findings] = await Promise.all([
                client.getInvestigation(ctx.deepTestCall, latest.investigationId),
                client.listFindings(ctx.deepTestCall, latest.investigationId),
              ])
              await syncReviewSnapshot(deps, latest.id, latest, inv)
              const standing = findings.filter(isStandingFinding)
              for (const f of standing) open[mapSeverity(f.severity)] += 1
              review = mapInvestigationToReview(inv, fallback, standing.length)
            }
          } catch {
            // Keep persisted review pointer if DeepTest2 is temporarily unreachable.
          }
        }
        return {
          id: row.id,
          name: row.name,
          open,
          repository: {
            host: sp.repositoryHost as 'git' | 'github' | 'gitlab',
            label: sp.repositoryLabel,
            branch: sp.branch,
          },
          defaultTracks: normalizeTracks(sp.defaultTracks),
          decepticonTarget: sp.decepticonTarget ?? null,
          review,
        }
      }),
  )

  const people = await buildProjectMembersRoster(deps, ctx, rows)
  return { locked: false, projects, waiting: [], people }
}

/**
 * The ordinary projects with a repository to review that this person may open, as Nessie last knew them.
 * Their pages find them through the project itself, so only a program asks for the list.
 */
export const listOrdinaryReviewedProjects = async (
  deps: DeepTestServiceDeps,
  { actor, tenant, actionContext }: AuthorizedActionContext,
) => {
  const teamId = tenant.teamId ?? actionContext.teamId
  if (!teamId) return []
  const rows = await deps.prisma.project.findMany({
    where: {
      organizationId: tenant.organizationId, isSecurityProject: false, channelRoot: false,
      deletedAt: null, archivedAt: null, deepTestRepository: { isNot: null },
      AND: [projectInTeamWhere(teamId, actor.actorId)],
    },
    select: {
      id: true, name: true,
      deepTestRepository: { select: { repositoryHost: true, repositoryLabel: true, branch: true } },
      deepTestReviews: {
        orderBy: { startedAt: 'desc' }, take: 1, select: { state: true, startedAt: true, finishedAt: true },
      },
    },
    orderBy: { createdAt: 'desc' },
  })
  const readable = await Promise.all(rows.map(async ({ id }) => (await deps.projectAccess?.(id))?.read === true))
  return rows.filter((_, index) => readable[index]).map(({ deepTestRepository, deepTestReviews, id, name }) => ({
    id, name,
    repository: {
      host: deepTestRepository!.repositoryHost, label: deepTestRepository!.repositoryLabel,
      branch: deepTestRepository!.branch,
    },
    latestReview: deepTestReviews[0] ?? null,
  }))
}

export const createSecurityProject = async (
  deps: DeepTestServiceDeps,
  actorContext: AuthorizedActionContext,
  requestId: string,
  input: {
    name: string
    host: 'git' | 'github' | 'gitlab'
    repository: string
    branch: string
    token?: string
    userIds: string[]
    tracks?: DeepTestReviewTrack[]
    decepticon?: ReviewLaunchOptions['decepticon']
    scope?: ReviewLaunchOptions['scope']
    inference?: ReviewLaunchOptions['inference']
  },
) => {
  const ctx = await resolveDeepTestContext(deps, actorContext, requestId)
  const { hasAccess } = await loadContractAndAccess(deps, ctx)
  if (!hasAccess) {
    throw new DeepTestServiceError(
      403,
      'DEEPTEST_ACCESS_REQUIRED',
      'Verify your identity and sign the organisation agreement before creating a security project.',
    )
  }

  const extraUserIds = [...new Set(input.userIds)].filter((id) => id !== ctx.userId)
  await resolveVerifiedSelectedTeamUsers(deps, ctx, extraUserIds)
  const repositoryUrl = canonicalRepoUrl(input.host, input.repository)
  const encryptedGitToken = input.token ? encryptGitToken(deps.encryptionKeyRing, input.token) : null
  const memberIds = [ctx.userId, ...extraUserIds]
  const tracks = normalizeTracks(input.tracks)

  const project = await deps.prisma.$transaction(async (tx) => {
    const created = await createProjectInTransaction(tx, {
      name: input.name,
      organizationId: ctx.organizationId,
      teamId: ctx.teamId,
      visibility: 'protected',
      isSecurityProject: true,
      memberUserIds: memberIds,
    })
    await tx.deepTestRepository.create({
      data: {
        projectId: created.id,
        organizationId: ctx.organizationId,
        teamId: ctx.teamId,
        repositoryHost: input.host,
        repositoryLabel: input.repository,
        repositoryUrl,
        branch: input.branch,
        encryptedGitToken,
        permissionDeclaredByUserId: ctx.userId,
        defaultTracks: tracks,
        decepticonTarget: input.decepticon?.target ?? null,
        decepticonWorkspace: input.decepticon?.workspace ?? null,
      },
    })
    return created
  })

  let investigationId: string | null = null
  let jobId: string | null = null
  let reviewStarted = false
  if (deps.deepTestClient || deps.deepTestIdentity) {
    try {
      const started = await triggerReviewJob(
        deps,
        ctx,
        {
          id: project.id,
          name: project.name,
          repositoryUrl,
          branch: input.branch,
          encryptedGitToken,
          defaultTracks: tracks,
          decepticonTarget: input.decepticon?.target ?? null,
          decepticonWorkspace: input.decepticon?.workspace ?? null,
        },
        {
          tracks,
          decepticon: input.decepticon,
          scope: input.scope,
          inference: input.inference,
        },
      )
      investigationId = started.investigationId
      jobId = started.jobId
      reviewStarted = reviewWillRun(started.status)
    } catch (error) {
      // Log diagnostic details while keeping the project so a review can be retried from the project page.
      console.error('[deeptest] failed to start initial investigation', {
        projectId: project.id,
        error: error instanceof Error ? error.message : String(error),
      })
    }
  }
  // An investigation id alone is not a started review: it can exist and still be waiting for someone.
  return { projectId: project.id, investigationId, jobId, tracks, reviewStarted }
}
