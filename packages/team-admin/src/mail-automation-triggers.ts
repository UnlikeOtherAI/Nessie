import type { Prisma, PrismaClient } from '@prisma/client'
import { assertMailRoutingLaunchMember, resolveMailRoutingDestination } from './mail-automation-destination.js'
import { createAgentTrigger } from './trigger-create.js'
import { ensurePersonalAssistantHomeInTransaction } from './personal-assistant-home.js'
import { resolveAgentConversation } from './agent-conversation.js'
import { isJsonRecord } from '@nessie/runtime'
import type { AuthorizedActionContext, ScheduledTriggerLaunchOrigin } from '@nessie/schemas'
import { EmailTriggerSetupError } from './email-trigger-conflicts.js'
import {
  defaultTriggerConversation, followTriggerDestination, triggerReportThreadId,
} from './agent-source-conversation.js'

/** Create only the canonical author-owned wake; no mailbox/tool grant is changed. */
export const ensureMailRoutingTrigger = async (
  tx: Prisma.TransactionClient,
  input: { accountId: string; source: 'mailbox' | 'provider'; agentId: string;
    launchOrigin: ScheduledTriggerLaunchOrigin; actorContext: AuthorizedActionContext; explicitExistingId?: string;
    destination?: { targetChannelId?: string; targetThreadId?: string } },
): Promise<string> => {
  const origin = input.launchOrigin
  const destination = input.destination ? await resolveMailRoutingDestination(tx, {
    agentId: input.agentId, organizationId: origin.organizationId, teamId: origin.teamId,
    userId: origin.userId, destination: input.destination }) : null
  if (input.explicitExistingId) {
    await tx.$queryRaw`SELECT id FROM agent_triggers WHERE id = ${input.explicitExistingId}::uuid FOR UPDATE`
    const rule = await tx.agentTrigger.findFirst({ where: { id: input.explicitExistingId, agentId: input.agentId,
      AND: [{ config: { path: ['mailboxRouting', 'accountId'], equals: input.accountId } },
        { config: { path: ['mailboxRouting', 'teamId'], equals: origin.teamId } }] },
    select: { id: true, config: true, enabled: true, status: true, retiredAt: true, targetChannelId: true,
      targetThreadId: true, reportThreadId: true } })
    if (rule && !rule.retiredAt) {
      if (!rule.enabled || rule.status !== 'active' || !isJsonRecord(rule.config)
        || rule.config['createdByUserId'] !== origin.userId) throw new EmailTriggerSetupError(
        'EMAIL_TRIGGER_READER_CONFLICT',
        'This inbox already has a saved reader. Manage it in Triggers or Incoming mail actions.',
      )
      // Naming the thread it already reports to is no change of destination.
      const sameRoute = input.destination?.targetThreadId !== undefined
        && input.destination.targetThreadId === triggerReportThreadId(rule)
      if (destination && !sameRoute) {
        await tx.agentTrigger.update({ where: { id: rule.id },
          data: { targetChannelId: destination.channelId, targetThreadId: destination.threadId } })
        await followTriggerDestination(tx, { triggerId: rule.id, before: rule,
          conversation: defaultTriggerConversation({ targetThreadId: input.destination?.targetThreadId }) })
      } else if (rule.targetChannelId) {
        await assertMailRoutingLaunchMember(tx, rule.targetChannelId, origin.userId)
      }
      return rule.id
    }
  }
  const agent = await tx.agent.findUniqueOrThrow({ where: { id: input.agentId }, select: { agentKind: true } })
  const target = destination ?? (agent.agentKind === 'personal_assistant'
    ? await ensurePersonalAssistantHomeInTransaction(tx, { agentId: input.agentId,
      organizationId: origin.organizationId, teamId: origin.teamId, userId: origin.userId })
    : await resolveAgentConversation(tx, { agentId: input.agentId, organizationId: origin.organizationId,
      teamId: origin.teamId, onBehalfOfUserId: origin.userId }))
  if (!target) throw new Error('Mail routing destination unavailable')
  await assertMailRoutingLaunchMember(tx, target.channelId, origin.userId)
  const trigger = await createAgentTrigger(tx as unknown as PrismaClient, input.agentId, {
    type: 'event', name: 'Mailbox folder action', enabled: true,
    targetChannelId: target.channelId, targetThreadId: target.threadId,
    // The routed room's General, or a thread the person named.
    conversation: defaultTriggerConversation({ targetThreadId: input.destination?.targetThreadId }),
    config: { events: ['comms.email.received'], filter: { connectionId: input.accountId },
      prompt: 'Review the newly arrived email in this exact mailbox and provider folder. Follow existing standing instructions and approval requirements. Do not send automatically without existing permission.' },
  }, { actorContext: input.actorContext, authorUserId: origin.userId,
    authorUoaIdentity: origin.uoaIdentity, launchOrigin: origin })
  if (!trigger) throw new Error('Mail routing trigger refused')
  await tx.agentTrigger.update({ where: { id: trigger.id }, data: { config: {
    ...(trigger.config as Record<string, Prisma.InputJsonValue>), createdByUserId: origin.userId,
    launchOrigin: origin as unknown as Prisma.InputJsonValue,
    mailboxRouting: { accountId: input.accountId, source: input.source, teamId: origin.teamId },
  } } })
  return trigger.id
}
