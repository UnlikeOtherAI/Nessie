import { Prisma, type PrismaClient } from '@prisma/client'
import { agentWorkingInTeamWhere, selectedTeamIdOf, teamViewerOf } from '@nessie/db'
import { AGENT_EDIT_AUTHORITY_ERROR_CODES, AgentEditAuthorityError, assertAgentEditAuthority, resolveAgentEditAuthority, type AgentEditAuthorityErrorCode } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { recordKnowledgeChange } from '@nessie/knowledge'

import { endTicketWorkForTrigger } from './ticket-trigger-teardown.js'
import { cancelAgentDelegations } from './agent-delegation-cancel.js'

export type DeleteAgentResult =
  | { kind: 'deleted'; agentId: string }
  | { kind: 'not_found' }
  | { kind: 'refused'; code: AgentEditAuthorityErrorCode; message: string }

const deletionActor = (actorContext: AuthorizedActionContext) => ({
  organizationId: actorContext.tenant.organizationId,
  // Preserve the admitted request: identity fields alone cannot consume its UOA custody.
  sourceActor: actorContext,
  teamId: actorContext.tenant.teamId ?? null,
  ...(actorContext.actionContext.uoaIdentity
    ? { uoaIdentity: actorContext.actionContext.uoaIdentity }
    : {}),
  userId: actorContext.actor.actorId,
})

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
export const resolveAgentDeletion = async (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext,
  agentId: string,
  siteAgentInstallationId?: string,
) => {
  const agent = await prisma.agent.findFirst({
    where: {
      id: agentId,
      organizationId: actorContext.tenant.organizationId,
      AND: [agentWorkingInTeamWhere(selectedTeamIdOf(actorContext.tenant), teamViewerOf(actorContext))],
    },
    select: {
      deletedAt: true, id: true, organizationId: true, ownerUserId: true,
      systemManaged: true, visibility: true,
      siteAgentInstallation: { select: { id: true, conversationEnabled: true } },
    },
  })
  if (!agent || agent.deletedAt) return { kind: 'not_found' as const }
  if (agent.siteAgentInstallation?.id !== siteAgentInstallationId
    && ((agent.siteAgentInstallation && !agent.siteAgentInstallation.conversationEnabled) || siteAgentInstallationId)) return { kind: 'not_found' as const }
  const authority = await resolveAgentEditAuthority(prisma, deletionActor(actorContext), agent)
  if (!authority.canEdit) return { kind: 'refused' as const, ...(authority.refusal ?? { code: AGENT_EDIT_AUTHORITY_ERROR_CODES.NOT_ENTITLED, message: 'You cannot change this agent.' }) }
  return { kind: 'allowed' as const, agent }
}

export const deleteAgent = async (
  prisma: PrismaClient, actorContext: AuthorizedActionContext, agentId: string, siteAgentInstallationId?: string,
): Promise<DeleteAgentResult> => {
  const admission = await resolveAgentDeletion(prisma, actorContext, agentId, siteAgentInstallationId)
  if (admission.kind !== 'allowed') return admission
  const { agent } = admission
  const now = new Date()
  const deleted = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${agent.id}), hashtext('agent_docs'))`)
    await tx.$queryRaw(Prisma.sql`SELECT id FROM agents WHERE id = ${agent.id}::uuid FOR UPDATE`)
    await assertAgentEditAuthority(tx, deletionActor(actorContext), agent)
    const claimed = await tx.agent.updateMany({
      where: {
        id: agent.id, organizationId: actorContext.tenant.organizationId, deletedAt: null,
        ownerUserId: agent.ownerUserId, visibility: agent.visibility, systemManaged: agent.systemManaged,
        AND: [agentWorkingInTeamWhere(selectedTeamIdOf(actorContext.tenant), teamViewerOf(actorContext))],
      },
      data: { deletedAt: now, name: 'Retired Agent', avatarAttachmentId: null, avatarBackgroundColor: null },
    })
    if (claimed.count === 0) return false
    // Mailbox retirement writes its trigger and deliveries. Lock the parents
    // before any run, including delegation cancellations, then cancel runs
    // before the mailbox can touch a delivery held by another cancellation.
    await tx.$queryRaw`SELECT id FROM agent_mailboxes WHERE agent_id = ${agent.id}::uuid ORDER BY id FOR UPDATE`
    await tx.$queryRaw`SELECT id FROM agent_triggers WHERE agent_id = ${agent.id}::uuid ORDER BY id FOR UPDATE`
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
    await tx.run.updateMany({ where: { agentId: agent.id, status: { in: ['pending', 'waiting_approval', 'waiting_input'] } }, data: { status: 'cancelled', finishedAt: now, cancelRequestedAt: now, cancelRequestedByUserId: actorContext.actor.actorId } })
    await tx.run.updateMany({ where: { agentId: agent.id, status: 'running', cancelRequestedAt: null }, data: { cancelRequestedAt: now, cancelRequestedByUserId: actorContext.actor.actorId } })
    // Mailbox retirement upserts its standing rule, so it must precede trigger removal.
    await tx.agentMailbox.updateMany({ where: { agentId: agent.id }, data: { deletedAt: now } })
    // Deleting the triggers nulls both references on pending messages. Remove
    // those launch markers first so none can be mistaken for a legacy chat.
    await tx.runThreadPendingMessage.deleteMany({ where: { agentId: agent.id } })
    await tx.agentTrigger.deleteMany({ where: { agentId: agent.id } })
    await tx.sendAuthorizationGrant.deleteMany({ where: { agentId: agent.id } })
    await tx.toolGrant.deleteMany({ where: { agentId: agent.id } })
    await tx.executorAgentOperationGrant.deleteMany({ where: { agentId: agent.id } })
    await tx.mailboxConnectionAgentAccess.deleteMany({ where: { agentId: agent.id } })
    // Keep the historical agent reference, but remove its entire document home.
    // Journal locks come last, after capability and document writes.
    const spaces = await tx.knowledgeSpace.findMany({
      where: { organizationId: actorContext.tenant.organizationId, ownerAgentId: agent.id, deletedAt: null },
      select: { id: true }, orderBy: { id: 'asc' },
    })
    await tx.knowledgeSpace.updateMany({
      where: { id: { in: spaces.map(space => space.id) }, ownerAgentId: agent.id }, data: { deletedAt: now },
    })
    for (const space of spaces) await recordKnowledgeChange(tx, {
      organizationId: actorContext.tenant.organizationId, spaceId: space.id, kind: 'space_archived',
      actor: { type: actorContext.actor.actorType === 'user' ? 'user' : 'agent', id: actorContext.actor.actorId },
    })
    return true
  }).catch((error: unknown) => {
    if (error instanceof AgentEditAuthorityError) return error
    throw error
  })
  if (deleted instanceof AgentEditAuthorityError) return { kind: 'refused', code: deleted.code, message: deleted.message }
  if (!deleted) return { kind: 'not_found' as const }
  return { kind: 'deleted', agentId: agent.id }
}
