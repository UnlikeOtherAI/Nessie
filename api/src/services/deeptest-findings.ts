import type { AuthorizedActionContext } from '@nessie/schemas'

import {
  DeepTestServiceError,
  requireDeepTestClient,
  resolveDeepTestContext,
  resolveVerifiedSelectedTeamUsers,
  type DeepTestServiceDeps,
} from './deeptest-access.js'
import { isStandingFinding, mapFindingDetail, mapSeverity } from './deeptest-mapper.js'
import {
  collectOwnedInvestigationIds,
  requireAuthorizedSecurityProject,
  resolveTrackForInvestigationId,
  ticketMapFor,
} from './deeptest-projects.js'

export const getSecurityFindingDetail = async (
  deps: DeepTestServiceDeps,
  actorContext: AuthorizedActionContext,
  requestId: string,
  projectId: string,
  findingId: string,
) => {
  const ctx = await resolveDeepTestContext(deps, actorContext, requestId)
  const project = await requireAuthorizedSecurityProject(deps, ctx, projectId)
  const finding = await requireDeepTestClient(deps).getFinding(ctx.deepTestCall, findingId)
  const owned = collectOwnedInvestigationIds(project.securityProjectReviews)
  if (!owned.has(finding.investigation_id) || !isStandingFinding(finding)) {
    throw new DeepTestServiceError(404, 'FINDING_NOT_FOUND', 'Finding not found in this project.')
  }
  const tickets = ticketMapFor(project.securityFindingTickets)
  const track =
    finding.track
    ?? resolveTrackForInvestigationId(project.securityProjectReviews, finding.investigation_id)
  return {
    finding: mapFindingDetail(finding, tickets.get(finding.id) ?? null, track),
    projectName: project.name,
    commit:
      project.securityProjectReviews.find((r) => {
        const ids = collectOwnedInvestigationIds([r])
        return ids.has(finding.investigation_id)
      })?.commit ?? 'HEAD',
  }
}

export const ensureSecurityFindingTicket = async (
  deps: DeepTestServiceDeps,
  actorContext: AuthorizedActionContext,
  requestId: string,
  projectId: string,
  findingId: string,
) => {
  const ctx = await resolveDeepTestContext(deps, actorContext, requestId)
  const project = await requireAuthorizedSecurityProject(deps, ctx, projectId)
  const existing = project.securityFindingTickets.find((item) => item.findingId === findingId)
  if (existing) {
    return {
      taskId: existing.taskId,
      key: `SEC-${existing.taskId.slice(0, 6).toUpperCase()}`,
      boardPath: `/projects/${project.id}/board`,
    }
  }
  const finding = await requireDeepTestClient(deps).getFinding(ctx.deepTestCall, findingId)
  const owned = collectOwnedInvestigationIds(project.securityProjectReviews)
  if (!owned.has(finding.investigation_id) || !isStandingFinding(finding)) {
    throw new DeepTestServiceError(404, 'FINDING_NOT_FOUND', 'Finding not found in this project.')
  }
  const defaultBoard = await deps.prisma.board.findFirst({
    where: { projectId: project.id, isDefault: true, archivedAt: null },
    select: { id: true },
  })
  const severity = mapSeverity(finding.severity)
  const priority =
    severity === 'critical' ? 'urgent' : severity === 'high' ? 'high' : severity === 'low' ? 'low' : 'medium'
  const task = await deps.prisma.$transaction(async (tx) => {
    const created = await tx.task.create({
      data: {
        organizationId: ctx.organizationId,
        projectId: project.id,
        boardId: defaultBoard?.id ?? null,
        title: finding.title,
        detail: [finding.statement, finding.impact, finding.recommendation].filter(Boolean).join('\n\n'),
        priority,
        createdByUserId: ctx.userId,
        ownerUserId: ctx.userId,
      },
    })
    await tx.securityFindingTicket.create({
      data: {
        projectId: project.id,
        organizationId: ctx.organizationId,
        investigationId: finding.investigation_id,
        findingId: finding.id,
        taskId: created.id,
      },
    })
    return created
  })
  return {
    taskId: task.id,
    key: `SEC-${task.id.slice(0, 6).toUpperCase()}`,
    boardPath: `/projects/${project.id}/board`,
  }
}

export const addSecurityProjectMember = async (
  deps: DeepTestServiceDeps,
  actorContext: AuthorizedActionContext,
  requestId: string,
  projectId: string,
  targetUserId: string,
) => {
  const ctx = await resolveDeepTestContext(deps, actorContext, requestId)
  await requireAuthorizedSecurityProject(deps, ctx, projectId)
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
  const project = await requireAuthorizedSecurityProject(deps, ctx, projectId)
  if (project.members.length <= 1) {
    throw new DeepTestServiceError(409, 'LAST_MEMBER_REQUIRED', 'A security project must keep at least one member.')
  }
  await deps.prisma.projectMember.deleteMany({ where: { projectId, userId: targetUserId } })
  return { ok: true }
}
