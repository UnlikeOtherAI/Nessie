import type { PrismaClient } from '@prisma/client'
import { agentWorkingInTeamWhere, selectedTeamIdOf } from '@nessie/db'
import { AGENT_EDIT_AUTHORITY_ERROR_CODES, resolveAgentEditAuthority, type AgentEditAuthorityErrorCode } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'

import { endTicketWorkForTrigger } from './ticket-trigger-teardown.js'
import { cancelAgentDelegations } from './agent-delegation-cancel.js'

export type DeleteAgentResult =
  | { kind: 'deleted'; agentId: string }
  | { kind: 'not_found' }
  | { kind: 'refused'; code: AgentEditAuthorityErrorCode; message: string }

/**
 * Shared soft delete. The transaction revokes every standing way an agent can act.
 *
 * The agent is looked up inside the caller's selected team before any authority
 * is asked (docs/standards/team-model.md → "The team is the data boundary"):
 * another team's agent is `not_found`, exactly as a missing id, for an
 * organisation owner or admin and for its own steward alike. A system agent is
 * an organisation row every team works with, so it is found and then refused
 * with its own code.
 */
export const deleteAgent = async (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext,
  agentId: string,
  siteAgentInstallationId?: string,
): Promise<DeleteAgentResult> => {
  const agent = await prisma.agent.findFirst({
    where: {
      id: agentId,
      organizationId: actorContext.tenant.organizationId,
      AND: [agentWorkingInTeamWhere(selectedTeamIdOf(actorContext.tenant))],
    },
    select: {
      deletedAt: true, id: true, organizationId: true, ownerUserId: true,
      systemManaged: true, visibility: true,
      siteAgentInstallation: { select: { id: true, conversationEnabled: true } },
    },
  })
  if (!agent || agent.deletedAt) return { kind: 'not_found' }
  if (agent.siteAgentInstallation?.id !== siteAgentInstallationId
    && ((agent.siteAgentInstallation && !agent.siteAgentInstallation.conversationEnabled) || siteAgentInstallationId)) return { kind: 'not_found' }
  const authority = await resolveAgentEditAuthority(prisma, {
    organizationId: actorContext.tenant.organizationId,
    // Preserve the admitted request: identity fields alone cannot consume its UOA custody.
    sourceActor: actorContext,
    teamId: actorContext.tenant.teamId ?? null,
    ...(actorContext.actionContext.uoaIdentity
      ? { uoaIdentity: actorContext.actionContext.uoaIdentity }
      : {}),
    userId: actorContext.actor.actorId,
  }, agent)
  if (!authority.canEdit) return { kind: 'refused', ...(authority.refusal ?? { code: AGENT_EDIT_AUTHORITY_ERROR_CODES.NOT_ENTITLED, message: 'You cannot change this agent.' }) }
  const now = new Date()
  const deleted = await prisma.$transaction(async (tx) => {
    const claimed = await tx.agent.updateMany({
      where: {
        id: agent.id, organizationId: actorContext.tenant.organizationId, deletedAt: null,
        AND: [agentWorkingInTeamWhere(selectedTeamIdOf(actorContext.tenant))],
      },
      data: { deletedAt: now },
    })
    if (claimed.count === 0) return false
    await cancelAgentDelegations(tx, {
      organizationId: actorContext.tenant.organizationId, agentId: agent.id,
      cancelledByUserId: actorContext.actor.actorId,
    })
    await tx.agentSpecialist.updateMany({
      where: { OR: [{ coordinatorAgentId: agent.id }, { specialistAgentId: agent.id }] },
      data: { enabled: false },
    })
    await tx.agentBinding.deleteMany({ where: { agentId: agent.id } })
    // Its ticket triggers' work and machine access end before the triggers go,
    // while they still know which trigger held them.
    const ticketTriggers = await tx.agentTrigger.findMany({
      where: { agentId: agent.id, type: 'ticket_changed' },
      select: { id: true },
    })
    for (const trigger of ticketTriggers) {
      await endTicketWorkForTrigger(tx, {
        actor: { requestId: actorContext.actionContext.requestId, userId: actorContext.actor.actorId },
        reason: 'trigger_deleted',
        triggerId: trigger.id,
      })
    }
    await tx.agentTrigger.deleteMany({ where: { agentId: agent.id } })
    await tx.run.updateMany({ where: { agentId: agent.id, status: { in: ['pending', 'waiting_approval', 'waiting_input'] } }, data: { status: 'cancelled', finishedAt: now, cancelRequestedAt: now, cancelRequestedByUserId: actorContext.actor.actorId } })
    await tx.run.updateMany({ where: { agentId: agent.id, status: 'running', cancelRequestedAt: null }, data: { cancelRequestedAt: now, cancelRequestedByUserId: actorContext.actor.actorId } })
    await tx.knowledgeSpace.updateMany({ where: { ownerAgentId: agent.id }, data: { ownerAgentId: null } })
    await tx.agentMailbox.updateMany({ where: { agentId: agent.id }, data: { deletedAt: now } })
    await tx.sendAuthorizationGrant.deleteMany({ where: { agentId: agent.id } })
    await tx.toolGrant.deleteMany({ where: { agentId: agent.id } })
    await tx.executorAgentOperationGrant.deleteMany({ where: { agentId: agent.id } })
    await tx.mailboxConnectionAgentAccess.deleteMany({ where: { agentId: agent.id } })
    return true
  })
  if (!deleted) return { kind: 'not_found' }
  return { kind: 'deleted', agentId: agent.id }
}
