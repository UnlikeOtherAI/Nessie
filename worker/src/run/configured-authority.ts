import type { PrismaClient } from '@prisma/client'
import { BoardResearchAuthorityError, isUuid, prepareBoardResearchSponsor } from '@nessie/team-admin'
import { carryPrivateTicketOwnerGrant, preparePrivateTicketOwnerGrant,
  type HumanAuthorityAdmission } from '@nessie/runtime'
import { AgentReminderAuthorizationSchema, AGENT_REMINDER_PURPOSE, HumanAuthorizationOriginSchema, TICKET_WORK_PURPOSE,
  type AuthorizedActionContext } from '@nessie/schemas'

export const conversationReminderAuthorityIsCurrent = async (
  prisma: Pick<PrismaClient, '$queryRaw'>, id: string | undefined,
): Promise<boolean> => {
  if (!id || !isUuid(id)) return false
  const [current] = await prisma.$queryRaw<{ id: string }[]>`
    SELECT delivery.id FROM agent_triggers rule
    JOIN agent_trigger_deliveries delivery ON delivery.trigger_id = rule.id AND delivery.dedupe_key = ${id}
    JOIN agent_reminders reminder ON reminder.id = ${id}::uuid
    WHERE rule.managed_source_key = ${`agent-reminder:${id}`} AND delivery.source = ${AGENT_REMINDER_PURPOSE}
      AND conversation_reminder_delivery_current(delivery.id)
      AND launch_run_contributors_current(reminder.created_by_run_id)
  `
  return Boolean(current)
}

/** No effective human or user-tool carrier is created for configured agent work. */
export const prepareConfiguredMachineAuthority = async (
  prisma: PrismaClient, admission: HumanAuthorityAdmission, actor: AuthorizedActionContext,
): Promise<{ status: 'allowed'; actorContext: AuthorizedActionContext } | { status: 'denied' | 'unavailable' }> => {
  const parsed = HumanAuthorizationOriginSchema.safeParse(actor.actionContext.authorizerOrigin)
  const teamId = actor.tenant.teamId ?? actor.actionContext.teamId
  const denied = { status: 'denied' as const }
  if (!parsed.success || !teamId || actor.actor.actorType !== 'agent' || actor.actionContext.effectiveUserId
    || actor.actionContext.uoaIdentity || parsed.data.organizationId !== actor.tenant.organizationId
    || parsed.data.teamId !== teamId) return denied
  const agent = await prisma.agent.findFirst({ where: { id: actor.actor.actorId,
    organizationId: actor.tenant.organizationId, teamId, deletedAt: null },
  select: { visibility: true, ownerUserId: true } })
  if (!agent || agent.visibility === 'private' && agent.ownerUserId !== parsed.data.userId) return denied
  if (actor.actionContext.purpose === AGENT_REMINDER_PURPOSE) {
    const reminder = actor.actionContext.machineSourceId ? await prisma.agentReminder.findFirst({ where: {
      id: actor.actionContext.machineSourceId, agentId: actor.actor.actorId,
      threadId: actor.actionContext.threadId, status: 'fired', workId: null,
    }, select: { authorizationOrigin: true } }) : null
    const authorization = AgentReminderAuthorizationSchema.safeParse(reminder?.authorizationOrigin)
    if (!await conversationReminderAuthorityIsCurrent(prisma, actor.actionContext.machineSourceId) || !authorization.success || authorization.data.kind !== 'human'
      || JSON.stringify(authorization.data.origin) !== JSON.stringify(parsed.data)) return denied
  }
  let triggerId: string | undefined
  if (actor.actionContext.purpose === TICKET_WORK_PURPOSE) {
    const work = actor.actionContext.ticketWorkId ? await prisma.agentTicketWork.findFirst({ where: {
      id: actor.actionContext.ticketWorkId, agentId: actor.actor.actorId, organizationId: actor.tenant.organizationId,
      ...(actor.actionContext.threadId ? { threadId: actor.actionContext.threadId } : {}),
    }, select: { ownerOrigin: true, triggerId: true, boardResearchAuthorization: true,
      researchReadyEventId: true } }) : null
    const original = HumanAuthorizationOriginSchema.safeParse(work?.ownerOrigin)
    if (!work?.triggerId || !original.success
      || JSON.stringify(original.data) !== JSON.stringify(parsed.data)) return denied
    triggerId = work.triggerId
    if (work.boardResearchAuthorization && !work.researchReadyEventId) {
      try {
        const sponsor = await prepareBoardResearchSponsor(prisma,
          { authorization: work.boardResearchAuthorization, triggerId }, admission)
        await prisma.$transaction(tx => sponsor.consume(tx, { workId: actor.actionContext.ticketWorkId }))
      } catch (error) {
        if (!(error instanceof BoardResearchAuthorityError)) throw error
        return { status: error.authorityReason === 'unavailable' ? 'unavailable' : 'denied' }
      }
    }
  }
  const prepared = await preparePrivateTicketOwnerGrant(admission, { origin: parsed.data,
    ownerUserId: parsed.data.userId, triggerId })
  if (prepared.decision.status !== 'allowed' || !prepared.grant) {
    return { status: prepared.decision.status === 'unavailable' ? 'unavailable' : 'denied' }
  }
  const carried = carryPrivateTicketOwnerGrant(actor, prepared.grant)
  return carried ? { status: 'allowed' as const, actorContext: carried } : denied
}
