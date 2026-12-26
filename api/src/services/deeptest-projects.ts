import {
  AT_REST_SECRET_PURPOSE,
  decryptWithKeyRing,
  encryptWithKeyRing,
  type DeepTestFindingRow,
  type EncryptedParts,
  type EncryptionKeyRing,
} from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { createProjectInTransaction } from '@nessie/team-admin'

import {
  buildProjectMembersRoster,
  DeepTestServiceError,
  loadContractAndAccess,
  loadWaitingProjects,
  optionalDeepTestClient,
  requireDeepTestClient,
  resolveDeepTestContext,
  resolveVerifiedSelectedTeamUsers,
  type DeepTestServiceDeps,
  type ResolvedDeepTestContext,
} from './deeptest-access.js'
import {
  mapCoverage,
  mapFindingSummary,
  mapInvestigationToReview,
  mapSeverity,
  mapTaskStatusToTicketProgress,
  reviewWillRun,
} from './deeptest-mapper.js'
import {
  adoptMatchingInvestigations,
  canonicalRepoUrl,
  syncReviewSnapshot,
} from './deeptest-review-sync.js'

const DEFAULT_PACK = 'software-security'

const encryptGitToken = (ring: EncryptionKeyRing, token: string): string =>
  JSON.stringify(encryptWithKeyRing(ring, AT_REST_SECRET_PURPOSE.deepTestGitToken, token))

const decryptGitToken = (ring: EncryptionKeyRing, payload: string | null): string | undefined => {
  if (!payload) return undefined
  const parts = JSON.parse(payload) as EncryptedParts
  return decryptWithKeyRing(ring, AT_REST_SECRET_PURPOSE.deepTestGitToken, parts).plaintext
}

const triggerInvestigation = async (
  deps: DeepTestServiceDeps,
  ctx: ResolvedDeepTestContext,
  project: { id: string; name: string; repositoryUrl: string; branch: string; encryptedGitToken: string | null },
) => {
  const client = requireDeepTestClient(deps)
  const rawToken = decryptGitToken(deps.encryptionKeyRing, project.encryptedGitToken)
  const credentialRef = rawToken
    ? (await client.storeSourceCredential(ctx.deepTestCall, rawToken)).credential_ref
    : undefined
  const packs = await client.listPacks(ctx.deepTestCall).catch(() => [])
  const preferredPack =
    packs.find((p) => p.name === DEFAULT_PACK)?.name ??
    packs.find((p) => p.name === 'software-architecture')?.name ??
    packs[0]?.name
  const pack = preferredPack
    ? ({ kind: 'installed', name: preferredPack } as const)
    : ({
        kind: 'topic',
        requirement: `Perform a thorough security and architecture vulnerability review of ${project.name}`,
      } as const)

  const created = await client.createInvestigation(ctx.deepTestCall, {
    pack,
    source: {
      kind: 'git',
      url: project.repositoryUrl,
      ref: project.branch,
      ...(credentialRef ? { credential_ref: credentialRef } : {}),
    },
    mode: 'bounded',
    name: `${project.name} (${project.branch})`.slice(0, 200),
  })
  // DeepTest2 starts a new investigation by itself once it has prepared the source, and refuses a
  // start until then. A refused start therefore says nothing: the investigation's status does.
  const started = await client
    .startInvestigation(ctx.deepTestCall, created.id)
    .catch(() => client.getInvestigation(ctx.deepTestCall, created.id).catch(() => created))

  await deps.prisma.$transaction(async (tx) => {
    await tx.securityProjectReview.create({
      data: {
        projectId: project.id,
        organizationId: ctx.organizationId,
        investigationId: started.id,
        packName: preferredPack ?? 'topic',
        branch: project.branch,
        commit: started.source?.revision?.slice(0, 64) ?? null,
        state: started.status || 'preparing',
        startedByUserId: ctx.userId,
        startedAt: started.started_at ? new Date(started.started_at) : new Date(),
      },
    })
    await tx.securityProject.update({
      where: { projectId: project.id },
      data: { latestInvestigationId: started.id },
    })
  })
  return started
}

export const requireAuthorizedSecurityProject = async (
  deps: DeepTestServiceDeps,
  ctx: ResolvedDeepTestContext,
  projectId: string,
) => {
  const { contract, hasAccess } = await loadContractAndAccess(deps, ctx)
  const project = await deps.prisma.project.findFirst({
    where: {
      id: projectId,
      organizationId: ctx.organizationId,
      teamId: ctx.teamId,
      isSecurityProject: true,
      deletedAt: null,
      members: { some: { userId: ctx.userId } },
    },
    include: {
      securityProject: true,
      securityProjectReviews: { orderBy: { startedAt: 'desc' } },
      securityFindingTickets: { include: { task: { select: { id: true, status: true } } } },
      members: {
        include: {
          user: { select: { id: true, displayName: true, email: true, uoaSub: true } },
        },
      },
    },
  })
  if (!project?.securityProject) {
    throw new DeepTestServiceError(404, 'SECURITY_PROJECT_NOT_FOUND', 'Security project not found.')
  }
  if (contract.viewer_kyc.state !== 'verified') {
    throw new DeepTestServiceError(403, 'DEEPTEST_KYC_REQUIRED', 'Verify your identity before opening this security project.')
  }
  if (!hasAccess) {
    throw new DeepTestServiceError(
      403,
      'DEEPTEST_AGREEMENT_REQUIRED',
      'The organisation agreement must be signed before opening this security project.',
    )
  }
  return project
}

export const ticketMapFor = (
  tickets: Array<{ findingId: string; taskId: string; task: { id: string; status: string } }>,
) =>
  new Map(
    tickets.map((row) => [
      row.findingId,
      {
        id: row.task.id,
        key: `SEC-${row.task.id.slice(0, 6).toUpperCase()}`,
        progress: mapTaskStatusToTicketProgress(row.task.status),
      },
    ]),
  )

export const listSecurityProjects = async (
  deps: DeepTestServiceDeps,
  actorContext: AuthorizedActionContext,
  requestId: string,
) => {
  // Called passively by the Projects sidebar on every page; return an empty list
  // when the team is not UOA-bound or compliance is not configured on this server.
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
      securityProject: true,
      securityProjectReviews: { orderBy: { startedAt: 'desc' }, take: 1 },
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
      .filter((row) => Boolean(row.securityProject))
      .map(async (row) => {
        const sp = row.securityProject!
        const latest = row.securityProjectReviews[0] ?? null
        const open = { critical: 0, high: 0, medium: 0, low: 0 }
        const fallback = latest
          ? {
              id: latest.investigationId,
              branch: latest.branch,
              commit: latest.commit,
              startedAt: latest.startedAt.toISOString(),
              finishedAt: latest.finishedAt?.toISOString() ?? null,
              state: latest.state,
            }
          : null
        let review = fallback
          ? mapInvestigationToReview({ id: fallback.id, status: fallback.state }, fallback, 0)
          : null
        if (client && latest && fallback) {
          try {
            const [inv, findings] = await Promise.all([
              client.getInvestigation(ctx.deepTestCall, latest.investigationId),
              client.listFindings(ctx.deepTestCall, latest.investigationId),
            ])
            await syncReviewSnapshot(deps, latest.id, latest, inv)
            for (const f of findings) {
              if ((f.status ?? '').toLowerCase() !== 'rejected') open[mapSeverity(f.severity)] += 1
            }
            review = mapInvestigationToReview(inv, fallback, findings.length)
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
          review,
        }
      }),
  )

  const people = await buildProjectMembersRoster(deps, ctx, rows)
  return { locked: false, projects, waiting: [], people }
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

  const project = await deps.prisma.$transaction(async (tx) => {
    const created = await createProjectInTransaction(tx, {
      name: input.name,
      organizationId: ctx.organizationId,
      teamId: ctx.teamId,
      visibility: 'protected',
      isSecurityProject: true,
      memberUserIds: memberIds,
    })
    await tx.securityProject.create({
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
      },
    })
    return created
  })

  let investigationId: string | null = null
  let reviewStarted = false
  if (deps.deepTestClient || deps.deepTestIdentity) {
    try {
      const started = await triggerInvestigation(deps, ctx, {
        id: project.id,
        name: project.name,
        repositoryUrl,
        branch: input.branch,
        encryptedGitToken,
      })
      investigationId = started.id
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
  return { projectId: project.id, investigationId, reviewStarted }
}

export const getSecurityProjectDetail = async (
  deps: DeepTestServiceDeps,
  actorContext: AuthorizedActionContext,
  requestId: string,
  projectId: string,
) => {
  const ctx = await resolveDeepTestContext(deps, actorContext, requestId)
  const project = await requireAuthorizedSecurityProject(deps, ctx, projectId)
  const sp = project.securityProject!
  const client = optionalDeepTestClient(deps)
  await adoptMatchingInvestigations(deps, ctx, [project])
  const tickets = ticketMapFor(project.securityFindingTickets)

  let findingsRows: DeepTestFindingRow[] = []
  let coverage = null
  const reviews = await Promise.all(
    project.securityProjectReviews.map(async (row, index) => {
      const fallback = {
        id: row.investigationId,
        branch: row.branch,
        commit: row.commit,
        startedAt: row.startedAt.toISOString(),
        finishedAt: row.finishedAt?.toISOString() ?? null,
        state: row.state,
      }
      if (!client) return mapInvestigationToReview({ id: row.investigationId, status: row.state }, fallback, 0)
      try {
        const inv = await client.getInvestigation(ctx.deepTestCall, row.investigationId)
        await syncReviewSnapshot(deps, row.id, row, inv)
        let findingCount = 0
        if (index === 0) {
          const [fRows, cov, reqs] = await Promise.all([
            client.listFindings(ctx.deepTestCall, row.investigationId),
            client.getCoverage(ctx.deepTestCall, row.investigationId).catch(() => inv.coverage ?? null),
            client.listRequirements(ctx.deepTestCall, row.investigationId).catch(() => []),
          ])
          findingsRows = fRows
          findingCount = fRows.length
          coverage = mapCoverage(cov, reqs)
        }
        return mapInvestigationToReview(inv, fallback, findingCount)
      } catch {
        return mapInvestigationToReview({ id: row.investigationId, status: row.state }, fallback, 0)
      }
    }),
  )

  const open = { critical: 0, high: 0, medium: 0, low: 0 }
  const findings = findingsRows.map((row) => {
    if ((row.status ?? '').toLowerCase() !== 'rejected') open[mapSeverity(row.severity)] += 1
    return mapFindingSummary(row, tickets.get(row.id) ?? null)
  })
  const members = await buildProjectMembersRoster(deps, ctx, [project])
  return {
    project: {
      id: project.id,
      name: project.name,
      open,
      repository: {
        host: sp.repositoryHost as 'git' | 'github' | 'gitlab',
        label: sp.repositoryLabel,
        branch: sp.branch,
      },
      review: reviews[0] ?? null,
    },
    reviews,
    findings,
    coverage,
    memberCount: members.length,
    members,
  }
}

export const startSecurityReview = async (
  deps: DeepTestServiceDeps,
  actorContext: AuthorizedActionContext,
  requestId: string,
  projectId: string,
) => {
  const ctx = await resolveDeepTestContext(deps, actorContext, requestId)
  const project = await requireAuthorizedSecurityProject(deps, ctx, projectId)
  const sp = project.securityProject!
  const started = await triggerInvestigation(deps, ctx, {
    id: project.id,
    name: project.name,
    repositoryUrl: sp.repositoryUrl,
    branch: sp.branch,
    encryptedGitToken: sp.encryptedGitToken,
  })
  return { investigationId: started.id, status: started.status }
}
