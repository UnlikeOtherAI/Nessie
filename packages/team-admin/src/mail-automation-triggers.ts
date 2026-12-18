import type { Prisma, PrismaClient } from '@prisma/client'
import { assertMailRoutingLaunchMember, resolveMailRoutingDestination } from './mail-automation-destination.js'
import { createAgentTrigger } from './trigger-create.js'
import { ensurePersonalAssistantHomeInTransaction } from './personal-assistant-home.js'
import { resolveAgentConversation } from './agent-conversation.js'
import { isJsonRecord } from '@nessie/runtime'
import type { AuthorizedActionContext, ScheduledTriggerLaunchOrigin, TriggerConversationChoice } from '@nessie/schemas'
import { EmailTriggerSetupError } from './email-trigger-conflicts.js'
import {
  clearedByNamedThread, defaultTriggerConversation, followTriggerDestination, refuseHereWithoutThread,
  triggerReportThreadId,
} from './agent-source-conversation.js'
import { lockLiveAgent } from './agent-source-transaction.js'

/** Create only the canonical author-owned wake; no mailbox/tool grant is changed. */
export const ensureMailRoutingTrigger = async (
  tx: Prisma.TransactionClient,
  input: { accountId: string; source: 'mailbox' | 'provider'; agentId: string;
    launchOrigin: ScheduledTriggerLaunchOrigin; actorContext: AuthorizedActionContext; explicitExistingId?: string;
    destination?: { targetChannelId?: string; targetThreadId?: string }
    /** The form's explicit choice; unset means the routed room's General, or the thread the person named. */
    conversation?: TriggerConversationChoice },
): Promise<string> => {
  const origin = input.launchOrigin
  // Before the routed room's General or the agent's DM is filled in, for a new rule and an existing one alike.
  refuseHereWithoutThread({ conversation: input.conversation, targetThreadId: input.destination?.targetThreadId })
  const conversation = input.conversation
    ?? defaultTriggerConversation({ targetThreadId: input.destination?.targetThreadId })
  const destination = input.destination ? await resolveMailRoutingDestination(tx, {
    agentId: input.agentId, organizationId: origin.organizationId, teamId: origin.teamId,
    userId: origin.userId, destination: input.destination }) : null
  if (input.explicitExistingId) {
    if (!await lockLiveAgent(tx, input.agentId)) {
      throw new EmailTriggerSetupError('EMAIL_TRIGGER_UNAVAILABLE', 'The email trigger could not be saved.')
    }
    await tx.$queryRaw`SELECT id FROM agent_triggers WHERE id = ${input.explicitExistingId}::uuid FOR UPDATE`
    const rule = await tx.agentTrigger.findFirst({ where: { id: input.explicitExistingId, agentId: input.agentId,
      AND: [{ config: { path: ['mailboxRouting', 'accountId'], equals: input.accountId } },
        { config: { path: ['mailboxRouting', 'teamId'], equals: origin.teamId } }] },
    select: { id: true, config: true, enabled: true, status: true, retiredAt: true, targetChannelId: true, type: true,
      targetThreadId: true, reportThreadId: true } })
    if (rule && !rule.retiredAt) {
      if (!rule.enabled || rule.status !== 'active' || !isJsonRecord(rule.config)
        || rule.config['createdByUserId'] !== origin.userId) throw new EmailTriggerSetupError(
        'EMAIL_TRIGGER_READER_CONFLICT',
        'This inbox already has a saved reader. Manage it in Triggers or Incoming mail actions.',
      )
      // Naming the thread it already reports to, or its own room with no thread,
      // is no change of destination.
      const namedThread = input.destination?.targetThreadId
      const sameRoute = namedThread !== undefined ? namedThread === triggerReportThreadId(rule)
        : destination?.channelId === rule.targetChannelId
      if (destination && !sameRoute) {
        await tx.agentTrigger.update({ where: { id: rule.id },
          data: { targetChannelId: destination.channelId, targetThreadId: destination.threadId,
            ...clearedByNamedThread({ targetThreadId: namedThread }) } })
        await followTriggerDestination(tx, { triggerId: rule.id, before: rule, conversation })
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
    conversation,
    config: { events: ['comms.email.received'], filter: { connectionId: input.accountId },
      prompt: 'Review the newly arrived email in this exact mailbox and provider folder. Follow existing standing instructions and approval requirements. Do not send automatically without existing permission.' },
  }, { actorContext: input.actorContext, authorUserId: origin.userId,
    authorUoaIdentity: origin.uoaIdentity, launchOrigin: origin,
    mailboxRouting: { accountId: input.accountId, source: input.source, teamId: origin.teamId } })
  if (!trigger) throw new Error('Mail routing trigger refused')
  return trigger.id
}
