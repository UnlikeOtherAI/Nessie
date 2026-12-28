import type { DeepTestFindingRow, DeepTestReviewTrack } from '@nessie/runtime'
import { projectInTeamWhere } from '@nessie/db'
import { ticketKey } from '@nessie/schemas'

import {
  DeepTestServiceError,
  loadContractAndAccess,
  type DeepTestServiceDeps,
  type ResolvedDeepTestContext,
} from './deeptest-access.js'
import { findingLineage, mapTaskStatusToTicketProgress, type FindingStanding } from './deeptest-mapper.js'

const VALID_TRACKS = new Set<DeepTestReviewTrack>(['security', 'decepticon', 'architecture'])

/** What an ordinary project may have reviewed. Security findings stay behind a security project's gate. */
export const ORDINARY_PROJECT_TRACKS: readonly DeepTestReviewTrack[] = ['architecture']

export const resolveTrackForInvestigationId = (
  reviews: Array<{ investigationId: string; trackInvestigations?: unknown; tracks?: string[] }>,
  investigationId: string,
): DeepTestReviewTrack | undefined => {
  for (const row of reviews) {
    // A review of one kind has nothing else to be.
    if (row.investigationId === investigationId && row.tracks?.length === 1) {
      return VALID_TRACKS.has(row.tracks[0] as DeepTestReviewTrack) ? row.tracks[0] as DeepTestReviewTrack : undefined
    }
    if (!row.trackInvestigations || typeof row.trackInvestigations !== 'object') continue
    for (const [track, id] of Object.entries(row.trackInvestigations as Record<string, unknown>)) {
      if (id === investigationId && VALID_TRACKS.has(track as DeepTestReviewTrack)) {
        return track as DeepTestReviewTrack
      }
    }
  }
  return undefined
}

const loadProject = async (deps: DeepTestServiceDeps, ctx: ResolvedDeepTestContext, projectId: string) =>
  deps.prisma.project.findFirst({
    where: {
      id: projectId, organizationId: ctx.organizationId, deletedAt: null, channelRoot: false,
      AND: [projectInTeamWhere(ctx.teamId, ctx.userId)],
    },
    include: {
      deepTestRepository: true,
      deepTestReviews: { orderBy: { startedAt: 'desc' } },
      deepTestFindingTickets: {
        orderBy: { createdAt: 'desc' },
        include: { task: { select: { id: true, number: true, status: true, archivedAt: true } } },
      },
      deepTestIgnoredFindings: true,
      members: {
        include: {
          user: { select: { id: true, displayName: true, email: true, uoaSub: true } },
        },
      },
    },
  })

type LoadedProject = NonNullable<Awaited<ReturnType<typeof loadProject>>>

/**
 * A project this person may see the reviews of, and whether they may act on them.
 *
 * A security project answers only its own members, each with a verified identity, under a signed
 * agreement. An ordinary project answers whoever can open the project, and takes changes from
 * whoever may change it. Either way a project that is not theirs looks like one that does not exist.
 */
export const requireReviewProject = async (
  deps: DeepTestServiceDeps,
  ctx: ResolvedDeepTestContext,
  projectId: string,
  use: 'read' | 'change' = 'read',
): Promise<LoadedProject & { canEdit: boolean }> => {
  const project = await loadProject(deps, ctx, projectId)
  if (!project?.isSecurityProject) {
    const readable = project ? await deps.projectAccess?.(projectId) : null
    if (!project || !readable?.read) {
      throw new DeepTestServiceError(404, 'PROJECT_NOT_FOUND', 'Project not found.')
    }
    const canEdit = readable.change && !project.archivedAt
    if (use === 'change' && !canEdit) {
      throw new DeepTestServiceError(403, 'PROJECT_CHANGE_REFUSED', 'You can read this project’s reviews but not change them.')
    }
    return { ...project, canEdit }
  }
  if (!project.deepTestRepository || !project.members.some((member) => member.userId === ctx.userId)) {
    throw new DeepTestServiceError(404, 'SECURITY_PROJECT_NOT_FOUND', 'Security project not found.')
  }
  const { contract, hasAccess } = await loadContractAndAccess(deps, ctx)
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
  return { ...project, canEdit: !project.archivedAt }
}

export type ReviewProject = Awaited<ReturnType<typeof requireReviewProject>>

/** For what only a security project has: its people, and reviews that look for vulnerabilities. */
export const requireSecurityProject = async (
  deps: DeepTestServiceDeps,
  ctx: ResolvedDeepTestContext,
  projectId: string,
): Promise<ReviewProject> => {
  const project = await requireReviewProject(deps, ctx, projectId, 'change')
  if (!project.isSecurityProject) {
    throw new DeepTestServiceError(404, 'SECURITY_PROJECT_NOT_FOUND', 'Security project not found.')
  }
  return project
}

/** Whether a ticket is still being worked on, as far as DeepTest's findings go. */
export const isOpenTicket = (task: { status: string; archivedAt: Date | null }): boolean =>
  !task.archivedAt && mapTaskStatusToTicketProgress(task.status) !== 'fixed'
  && task.status !== 'cancelled' && task.status !== 'failed'

/**
 * Reads what was decided about each finding. The next review reports the same problem under a new id, so a
 * decision follows its lineage. A ticket somebody closed is the exception: a review that finds the
 * problem again after that says it is still there, and it needs deciding again.
 */
export const loadFindingStandings = async (
  deps: DeepTestServiceDeps,
  ctx: ResolvedDeepTestContext,
  project: ReviewProject,
): Promise<(finding: Pick<DeepTestFindingRow, 'fingerprint' | 'id' | 'provenance'>) => FindingStanding> => {
  const byFinding = new Map(project.deepTestFindingTickets.map((row) => [row.findingId, row]))
  // Newest first, so the first one of a lineage is the one that counts.
  const byLineage = new Map<string, (typeof project.deepTestFindingTickets)[number]>()
  for (const row of project.deepTestFindingTickets) {
    if (row.lineage && isOpenTicket(row.task) && !byLineage.has(row.lineage)) byLineage.set(row.lineage, row)
  }
  const ignored = new Map(project.deepTestIgnoredFindings.map((row) => [row.lineage, row]))
  const people = ignored.size === 0 ? [] : await deps.personDisplays.resolve(deps.prisma, {
    organizationId: ctx.organizationId,
    teamId: ctx.teamId,
    userIds: [...new Set(project.deepTestIgnoredFindings.map((row) => row.ignoredByUserId))],
    identity: ctx.uoaIdentity,
    externalOrgId: ctx.externalOrgId,
  })
  const names = new Map(people.map((person) => [person.userId, person.displayName]))
  return (finding) => {
    const row = byFinding.get(finding.id) ?? byLineage.get(findingLineage(finding))
    if (row) {
      return {
        decision: 'ticket',
        ignored: null,
        ticket: {
          id: row.task.id,
          key: ticketKey(project.abbreviation, row.task.number) ?? '',
          progress: mapTaskStatusToTicketProgress(row.task.status),
        },
      }
    }
    const aside = ignored.get(findingLineage(finding))
    return aside
      ? {
          decision: 'ignored',
          ignored: { at: aside.createdAt.toISOString(), by: names.get(aside.ignoredByUserId) ?? null },
          ticket: null,
        }
      : { decision: 'new', ignored: null, ticket: null }
  }
}
