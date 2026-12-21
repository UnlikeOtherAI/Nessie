import {
  AT_REST_SECRET_PURPOSE,
  decryptWithKeyRing,
  encryptWithKeyRing,
  type DeepTestFindingRow,
  type DeepTestReportRow,
  type DeepTestReviewTrack,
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
  type DeepTestServiceDeps,
  type ResolvedDeepTestContext,
} from './deeptest-access.js'
import {
  mapCoverage,
  mapFindingSummary,
  mapInvestigationToReview,
  mapJobToReview,
  mapReport,
  mapSeverity,
  mapTaskStatusToTicketProgress,
} from './deeptest-mapper.js'

const DEFAULT_PACK = 'software-security'
const VALID_TRACKS = new Set<DeepTestReviewTrack>(['security', 'decepticon', 'architecture'])

const normalizeTracks = (raw: readonly string[] | null | undefined): DeepTestReviewTrack[] => {
  const valid = (raw ?? []).filter((t): t is DeepTestReviewTrack => VALID_TRACKS.has(t as DeepTestReviewTrack))
  return valid.length ? [...new Set(valid)] : ['security']
}

const canonicalRepoUrl = (host: 'git' | 'github' | 'gitlab', repository: string): string => {
  const trimmed = repository.trim()
  if (host === 'github') {
    if (/^https?:\/\//i.test(trimmed)) return trimmed
    return `https://github.com/${trimmed.replace(/^\/+/, '').replace(/\.git$/i, '')}.git`
  }
  if (host === 'gitlab') {
    if (/^https?:\/\//i.test(trimmed)) return trimmed
    return `https://gitlab.com/${trimmed.replace(/^\/+/, '').replace(/\.git$/i, '')}.git`
  }
  return trimmed
}

const encryptGitToken = (ring: EncryptionKeyRing, token: string): string =>
  JSON.stringify(encryptWithKeyRing(ring, AT_REST_SECRET_PURPOSE.deepTestGitToken, token))

const decryptGitToken = (ring: EncryptionKeyRing, payload: string | null): string | undefined => {
  if (!payload) return undefined
  const parts = JSON.parse(payload) as EncryptedParts
  return decryptWithKeyRing(ring, AT_REST_SECRET_PURPOSE.deepTestGitToken, parts).plaintext
}

export type ReviewLaunchOptions = {
  tracks?: DeepTestReviewTrack[]
  decepticon?: {
    target?: string
    workspace?: string
    instruction?: string
    approveRoe?: string
  }
  scope?: {
    changedSince?: string
  }
}

const triggerReviewJob = async (
  deps: DeepTestServiceDeps,
  ctx: ResolvedDeepTestContext,
  project: {
    id: string
    name: string
    repositoryUrl: string
    branch: string
    encryptedGitToken: string | null
    defaultTracks?: string[]
    decepticonTarget?: string | null
    decepticonWorkspace?: string | null
  },
  options: ReviewLaunchOptions = {},
) => {
  const client = requireDeepTestClient(deps)
  const rawToken = decryptGitToken(deps.encryptionKeyRing, project.encryptedGitToken)
  const credentialRef = rawToken
    ? (await client.storeSourceCredential(ctx.deepTestCall, rawToken)).credential_ref
    : undefined
  const tracks = normalizeTracks(options.tracks ?? project.defaultTracks)

  if (client.createJob) {
    const decepticonTarget = options.decepticon?.target ?? project.decepticonTarget ?? undefined
    const decepticonWorkspace = options.decepticon?.workspace ?? project.decepticonWorkspace ?? undefined
    const decepticonPayload = tracks.includes('decepticon')
      ? {
          ...(decepticonTarget ? { target: decepticonTarget } : {}),
          ...(decepticonWorkspace ? { workspace: decepticonWorkspace } : {}),
          ...(options.decepticon?.instruction ? { instruction: options.decepticon.instruction } : {}),
          ...(options.decepticon?.approveRoe ? { approve_roe: options.decepticon.approveRoe } : {}),
        }
      : undefined
    const job = await client.createJob(ctx.deepTestCall, {
      name: `${project.name} (${project.branch})`,
      source: {
        kind: 'git',
        url: project.repositoryUrl,
        ref: project.branch,
        ...(credentialRef ? { credential_ref: credentialRef } : {}),
      },
      tracks,
      ...(options.scope?.changedSince ? { scope: { changed_since: options.scope.changedSince } } : {}),
      ...(decepticonPayload && Object.keys(decepticonPayload).length ? { decepticon: decepticonPayload } : {}),
      autostart: true,
    })

    const primaryInvestigationId = job.tracks[0]?.investigation_id ?? job.id
    const trackInvestigations = Object.fromEntries(job.tracks.map((t) => [t.track, t.investigation_id]))

    await deps.prisma.$transaction(async (tx) => {
      await tx.securityProjectReview.create({
        data: {
          projectId: project.id,
          organizationId: ctx.organizationId,
          investigationId: primaryInvestigationId,
          jobId: job.id,
          tracks,
          trackInvestigations,
          packName: tracks.join(','),
          branch: project.branch,
          commit: job.source.revision?.slice(0, 64) ?? null,
          state: job.status || 'preparing',
          startedByUserId: ctx.userId,
          startedAt: job.started_at ? new Date(job.started_at) : new Date(),
        },
      })
      await tx.securityProject.update({
        where: { projectId: project.id },
        data: {
          latestInvestigationId: primaryInvestigationId,
          latestJobId: job.id,
          defaultTracks: tracks,
          ...(decepticonTarget ? { decepticonTarget } : {}),
          ...(decepticonWorkspace ? { decepticonWorkspace } : {}),
        },
      })
    })
    return {
      investigationId: primaryInvestigationId,
      jobId: job.id,
      tracks,
      status: job.status,
    }
  }

  // Fallback for legacy single-investigation clients (e.g. legacy test mocks)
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
    mode: 'complete',
    title: `${project.name} (${project.branch})`,
  })
  const started = await client.startInvestigation(ctx.deepTestCall, created.id).catch(() => created)

  await deps.prisma.$transaction(async (tx) => {
    await tx.securityProjectReview.create({
      data: {
        projectId: project.id,
        organizationId: ctx.organizationId,
        investigationId: started.id,
        tracks,
        trackInvestigations: { [tracks[0]!]: started.id },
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
  return {
    investigationId: started.id,
    jobId: null,
    tracks,
    status: started.status,
  }
}

export const collectOwnedInvestigationIds = (
  reviews: Array<{ investigationId: string; trackInvestigations?: unknown }>,
): Set<string> => {
  const owned = new Set<string>()
  for (const row of reviews) {
    if (row.investigationId) owned.add(row.investigationId)
    if (row.trackInvestigations && typeof row.trackInvestigations === 'object') {
      for (const value of Object.values(row.trackInvestigations as Record<string, unknown>)) {
        if (typeof value === 'string' && value) owned.add(value)
      }
    }
  }
  return owned
}

export const resolveTrackForInvestigationId = (
  reviews: Array<{ investigationId: string; trackInvestigations?: unknown }>,
  investigationId: string,
): DeepTestReviewTrack | undefined => {
  for (const row of reviews) {
    if (row.trackInvestigations && typeof row.trackInvestigations === 'object') {
      for (const [track, id] of Object.entries(row.trackInvestigations as Record<string, unknown>)) {
        if (id === investigationId && VALID_TRACKS.has(track as DeepTestReviewTrack)) {
          return track as DeepTestReviewTrack
        }
      }
    }
  }
  return undefined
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
  const projects = await Promise.all(
    rows
      .filter((row) => Boolean(row.securityProject))
      .map(async (row) => {
        const sp = row.securityProject!
        const latest = row.securityProjectReviews[0] ?? null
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
              for (const [sev, count] of Object.entries(job.findings_by_severity)) {
                open[mapSeverity(sev)] += count
              }
              review = mapJobToReview(job, fallback)
            } else {
              const [inv, findings] = await Promise.all([
                client.getInvestigation(ctx.deepTestCall, latest.investigationId),
                client.listFindings(ctx.deepTestCall, latest.investigationId),
              ])
              for (const f of findings) {
                if ((f.status ?? '').toLowerCase() !== 'rejected') open[mapSeverity(f.severity)] += 1
              }
              review = mapInvestigationToReview(inv, fallback, findings.length)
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

  const repositoryUrl = canonicalRepoUrl(input.host, input.repository)
  const encryptedGitToken = input.token ? encryptGitToken(deps.encryptionKeyRing, input.token) : null
  const memberIds = [...new Set([ctx.userId, ...input.userIds])]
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
        defaultTracks: tracks,
        decepticonTarget: input.decepticon?.target ?? null,
        decepticonWorkspace: input.decepticon?.workspace ?? null,
      },
    })
    return created
  })

  let investigationId: string | null = null
  let jobId: string | null = null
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
        },
      )
      investigationId = started.investigationId
      jobId = started.jobId
    } catch {
      // Project stays created; review can be started again from the project page.
    }
  }
  return { projectId: project.id, investigationId, jobId, tracks }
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
  const tickets = ticketMapFor(project.securityFindingTickets)

  let findingsRows: DeepTestFindingRow[] = []
  let reportRows: DeepTestReportRow[] = []
  let coverage = null
  const reviews = await Promise.all(
    project.securityProjectReviews.map(async (row, index) => {
      const tracks = normalizeTracks(row.tracks)
      const fallback = {
        id: row.jobId ?? row.investigationId,
        jobId: row.jobId ?? null,
        tracks,
        branch: row.branch,
        commit: row.commit,
        startedAt: row.startedAt.toISOString(),
        finishedAt: row.finishedAt?.toISOString() ?? null,
        state: row.state,
      }
      if (!client) return mapInvestigationToReview({ id: row.investigationId, status: row.state }, fallback, 0)
      try {
        if (row.jobId && client.getJob) {
          const job = await client.getJob(ctx.deepTestCall, row.jobId)
          if (index === 0) {
            const primaryTrackInv =
              job.tracks.find((t) => t.track === 'security')?.investigation_id ??
              job.tracks.find((t) => t.track === 'architecture')?.investigation_id ??
              job.tracks[0]?.investigation_id ??
              row.investigationId
            const [fRows, rRows, cov, reqs] = await Promise.all([
              client.listJobFindings
                ? client.listJobFindings(ctx.deepTestCall, row.jobId)
                : client.listFindings(ctx.deepTestCall, primaryTrackInv),
              client.listJobReports
                ? client.listJobReports(ctx.deepTestCall, row.jobId).catch(() => job.tracks.flatMap((t) => t.reports))
                : Promise.resolve(job.tracks.flatMap((t) => t.reports)),
              client.getCoverage(ctx.deepTestCall, primaryTrackInv).catch(() => null),
              client.listRequirements(ctx.deepTestCall, primaryTrackInv).catch(() => []),
            ])
            findingsRows = fRows
            reportRows = rRows
            coverage = mapCoverage(cov, reqs)
          }
          return mapJobToReview(job, fallback)
        }
        const inv = await client.getInvestigation(ctx.deepTestCall, row.investigationId)
        let findingCount = 0
        if (index === 0) {
          const [fRows, rRows, cov, reqs] = await Promise.all([
            client.listFindings(ctx.deepTestCall, row.investigationId),
            client.listInvestigationReports
              ? client.listInvestigationReports(ctx.deepTestCall, row.investigationId).catch(() => [])
              : Promise.resolve([]),
            client.getCoverage(ctx.deepTestCall, row.investigationId).catch(() => inv.coverage ?? null),
            client.listRequirements(ctx.deepTestCall, row.investigationId).catch(() => []),
          ])
          findingsRows = fRows
          reportRows = rRows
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
    const track = row.track ?? resolveTrackForInvestigationId(project.securityProjectReviews, row.investigation_id)
    return mapFindingSummary(row, tickets.get(row.id) ?? null, track)
  })
  const reports = reportRows.map(mapReport)
  const members = await buildProjectMembersRoster(deps, ctx, [project])
  const hasLatestReview = project.securityProjectReviews.length > 0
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
      defaultTracks: normalizeTracks(sp.defaultTracks),
      decepticonTarget: sp.decepticonTarget ?? null,
      review: reviews[0] ?? null,
    },
    reviews,
    findings,
    coverage,
    reports,
    liveWsPath: hasLatestReview ? `/api/v1/integrations/deeptest/projects/${project.id}/ws` : null,
    memberCount: members.length,
    members,
  }
}

export const startSecurityReview = async (
  deps: DeepTestServiceDeps,
  actorContext: AuthorizedActionContext,
  requestId: string,
  projectId: string,
  options: ReviewLaunchOptions = {},
) => {
  const ctx = await resolveDeepTestContext(deps, actorContext, requestId)
  const project = await requireAuthorizedSecurityProject(deps, ctx, projectId)
  const sp = project.securityProject!
  return triggerReviewJob(
    deps,
    ctx,
    {
      id: project.id,
      name: project.name,
      repositoryUrl: sp.repositoryUrl,
      branch: sp.branch,
      encryptedGitToken: sp.encryptedGitToken,
      defaultTracks: sp.defaultTracks,
      decepticonTarget: sp.decepticonTarget,
      decepticonWorkspace: sp.decepticonWorkspace,
    },
    options,
  )
}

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
  throw new DeepTestServiceError(503, 'REPORTS_UNAVAILABLE', 'DeepTest report generation is not supported by this client.')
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
  // Verify the report belongs to one of this project's reviews before streaming its bytes.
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
    throw new DeepTestServiceError(503, 'REPORTS_UNAVAILABLE', 'DeepTest report retrieval is not supported by this client.')
  }
  return fn(ctx.deepTestCall, reportId)
}

export const controlSecurityProjectReview = async (
  deps: DeepTestServiceDeps,
  actorContext: AuthorizedActionContext,
  requestId: string,
  projectId: string,
  input: { action: 'pause' | 'resume' | 'cancel' | 'retry-blocked'; track?: DeepTestReviewTrack; reason?: string },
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
