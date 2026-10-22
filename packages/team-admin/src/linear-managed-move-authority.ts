import { consumeActorHumanAuthority, privateTicketOwnerGrantForActor } from '@nessie/runtime'
import type { Prisma, PrismaClient } from '@prisma/client'
import { projectOwningTeamId } from '@nessie/db'
import { resolveLiveEntitlementDecision, resolvePrivateTicketWorkAuthority, type ResolveLiveEntitlementsDeps } from '@nessie/runtime'
import { isAdminRole, type AuthorizedActionContext, type TaskEventOrigin } from '@nessie/schemas'
import { findAccessibleTask, type AgentTaskActor } from './task-access.js'
import type { ProjectViewer } from './project-structure.js'
import { canModifyProject } from './resource-authority.js'

export type ManagedTaskMoveActor = {
  actorId: string | null; agentId?: string | null; unattended?: boolean;
  actorContext?: AuthorizedActionContext; origin?: TaskEventOrigin
}

/** A display projection never grants its canonical ticket, and an agent never reconstructs a human requester. */
export const authorizeManagedTaskMove = async (
  prisma: PrismaClient, tx: Prisma.TransactionClient,
  input: ManagedTaskMoveActor & { organizationId: string; taskId: string;
    projectId: string; boardId: string; displayProjectId: string; displayBoardId: string },
  deps: ResolveLiveEntitlementsDeps = {},
): Promise<ProjectViewer | AgentTaskActor | null> => {
  void prisma
  void deps
  const actor = input.actorContext
  const teamId = actor?.tenant.teamId
  if (!actor || !teamId || actor.tenant.organizationId !== input.organizationId
    || await projectOwningTeamId(tx, input.projectId) !== teamId
    || await projectOwningTeamId(tx, input.displayProjectId) !== teamId) return null
  if (input.actorId) {
    if (actor.actor.actorType !== 'user' || actor.actor.actorId !== input.actorId) return null
    const organization = await tx.organization.findUnique({ where: { id: input.organizationId },
      select: { externalOrgId: true } })
    if (!organization) return null
    const decision = organization.externalOrgId ? await consumeActorHumanAuthority(tx, actor)
      : await resolveLiveEntitlementDecision(tx, { organizationId: input.organizationId,
        userId: input.actorId, uoaIdentity: actor.actionContext.uoaIdentity }, { settings: null })
    if (decision.status === 'unavailable') throw new Error('UOA_AUTHORIZATION_UNAVAILABLE')
    if (decision.status !== 'allowed') return null
    const live = decision.entitlements
    const member = live.kind === 'local' ? await tx.organizationMember.findUnique({ where: {
      organizationId_userId: { organizationId: input.organizationId, userId: input.actorId },
    }, select: { role: true, deactivatedAt: true } }) : null
    if (live.kind === 'uoa' ? !live.teamIds.includes(teamId)
      : !member || member.deactivatedAt || !await tx.teamMember.count({ where: { teamId, userId: input.actorId } })) {
      return null
    }
    const viewer: ProjectViewer = { organizationId: input.organizationId, teamId, userId: input.actorId,
      isOrganizationAdmin: isAdminRole(live.kind === 'uoa' ? live.organizationRole : member!.role) }
    if (!await canModifyProject(tx, viewer, input.projectId)
      || !await canModifyProject(tx, viewer, input.displayProjectId)
      || !await findAccessibleTask(tx as PrismaClient, viewer, input.taskId)) return null
    return viewer
  }
  if (!input.agentId || input.origin?.kind !== 'agent' || input.origin.agentId !== input.agentId
    || actor.actor.actorType !== 'agent' || actor.actor.actorId !== input.agentId
    || input.displayBoardId !== input.boardId) return null
  const agent = await tx.agent.findFirst({ where: { id: input.agentId, organizationId: input.organizationId,
    teamId, deletedAt: null }, select: { visibility: true } })
  if (!agent) return null
  const viewer: AgentTaskActor = { organizationId: input.organizationId, teamId, agentId: input.agentId,
    userId: null, isOrganizationAdmin: false, unattended: true, origin: input.origin }
  if (agent.visibility === 'private') {
    const run = await tx.run.findUnique({ where: { id: input.origin.runId },
      select: { threadId: true, ticketWorkId: true } })
    const authority = run?.ticketWorkId ? await resolvePrivateTicketWorkAuthority(tx, {
      organizationId: input.organizationId, agentId: input.agentId, runId: input.origin.runId,
      threadId: run.threadId, ticketWorkId: run.ticketWorkId, taskId: input.taskId, mode: 'mutate',
    }, { ...deps, ownerGrant: privateTicketOwnerGrantForActor(actor) }) : null
    return authority?.boardId === input.boardId ? viewer : null
  }
  return await findAccessibleTask(tx as PrismaClient, viewer, input.taskId) ? viewer : null
}
