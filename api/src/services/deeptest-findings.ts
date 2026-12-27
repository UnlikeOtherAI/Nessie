import type { AuthorizedActionContext } from '@nessie/schemas'

import {
  DeepTestServiceError,
  requireDeepTestClient,
  resolveDeepTestContext,
  resolveVerifiedSelectedTeamUsers,
  type DeepTestServiceDeps,
} from './deeptest-access.js'
import { importFindings, readProjectFinding } from './deeptest-import.js'
import { mapFindingDetail, shortCommit } from './deeptest-mapper.js'
import {
  loadFindingStandings,
  requireReviewProject,
  requireSecurityProject,
  resolveTrackForInvestigationId,
} from './deeptest-review-project.js'
import { collectOwnedInvestigationIds } from './deeptest-review-sync.js'

export const getFindingDetail = async (
  deps: DeepTestServiceDeps,
  actorContext: AuthorizedActionContext,
  requestId: string,
  projectId: string,
  findingId: string,
) => {
  const ctx = await resolveDeepTestContext(deps, actorContext, requestId)
  const project = await requireReviewProject(deps, ctx, projectId)
  const finding = await readProjectFinding(requireDeepTestClient(deps), ctx, project, findingId)
  const standingOf = await loadFindingStandings(deps, ctx, project)
  const review = project.deepTestReviews.find((row) =>
    collectOwnedInvestigationIds([row]).has(finding.investigation_id))
  return {
    finding: mapFindingDetail(finding, {
      standing: standingOf(finding),
      track: finding.track ?? resolveTrackForInvestigationId(project.deepTestReviews, finding.investigation_id),
    }),
    projectName: project.name,
    security: project.isSecurityProject,
    canEdit: project.canEdit,
    commit: shortCommit(review?.commit),
  }
}

/** The ticket of one finding, made now if it has none. */
export const ensureFindingTicket = async (
  deps: DeepTestServiceDeps,
  actorContext: AuthorizedActionContext,
  requestId: string,
  projectId: string,
  findingId: string,
) => {
  const made = await importFindings(deps, actorContext, requestId, projectId, { findingIds: [findingId], groupBy: 'none' })
  const [ticket] = made.tickets
  if (ticket) return { taskId: ticket.taskId, key: ticket.key, boardPath: made.boardPath }
  const { finding } = await getFindingDetail(deps, actorContext, requestId, projectId, findingId)
  if (!finding.ticket?.id) {
    throw new DeepTestServiceError(409, 'TICKET_NOT_MADE', 'The ticket could not be made. Try again.')
  }
  return { taskId: finding.ticket.id, key: finding.ticket.key, boardPath: made.boardPath }
}

export const addSecurityProjectMember = async (
  deps: DeepTestServiceDeps,
  actorContext: AuthorizedActionContext,
  requestId: string,
  projectId: string,
  targetUserId: string,
) => {
  const ctx = await resolveDeepTestContext(deps, actorContext, requestId)
  await requireSecurityProject(deps, ctx, projectId)
  await resolveVerifiedSelectedTeamUsers(deps, ctx, [targetUserId])
  await deps.prisma.projectMember.upsert({
    where: { projectId_userId: { projectId, userId: targetUserId } },
    create: { projectId, userId: targetUserId, role: 'member' },
    update: {},
  })
  return { ok: true }
}

export const removeSecurityProjectMember = async (
  deps: DeepTestServiceDeps,
  actorContext: AuthorizedActionContext,
  requestId: string,
  projectId: string,
  targetUserId: string,
) => {
  const ctx = await resolveDeepTestContext(deps, actorContext, requestId)
  const project = await requireSecurityProject(deps, ctx, projectId)
  if (project.members.length <= 1) {
    throw new DeepTestServiceError(409, 'LAST_MEMBER_REQUIRED', 'A security project must keep at least one member.')
  }
  await deps.prisma.projectMember.deleteMany({ where: { projectId, userId: targetUserId } })
  return { ok: true }
}
