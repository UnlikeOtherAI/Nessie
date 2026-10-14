import type { Prisma, PrismaClient } from '@prisma/client'
import { EmailTriggerSetupError } from './email-trigger-conflicts.js'
import { resolveExecutionTarget } from './trigger-core.js'
import { createAgentTrigger } from './trigger-create.js'
import { ensurePersonalAssistantHomeInTransaction } from './personal-assistant-home.js'
import { resolveAgentConversation } from './agent-conversation.js'
import { isJsonRecord } from '@nessie/runtime'
import type { ScheduledTriggerLaunchOrigin } from '@nessie/schemas'

/** Create only the canonical author-owned wake; no mailbox/tool grant is changed. */
export const ensureMailRoutingTrigger = async (
  tx: Prisma.TransactionClient,
  input: { accountId: string; source: 'mailbox' | 'provider'; agentId: string;
    launchOrigin: ScheduledTriggerLaunchOrigin; existingId?: string;
    destination?: { targetChannelId?: string; targetThreadId?: string } },
): Promise<string> => {
  const origin = input.launchOrigin
  const destination = input.destination
    ? await resolveExecutionTarget(tx, input.agentId, input.destination) : null
  if (input.destination) {
    const channel = destination && await tx.channel.findFirst({ where: { id: destination.channelId,
      organizationId: origin.organizationId, teamId: origin.teamId,
      OR: [{ visibility: 'public' }, { members: { some: { userId: origin.userId } } }] }, select: { id: true } })
    if (!channel) throw new EmailTriggerSetupError('EMAIL_TRIGGER_DESTINATION_UNAVAILABLE',
      'Choose a readable channel in this team where the agent is already bound.')
  }
  if (input.existingId) {
    const existing = await tx.agentTrigger.findFirst({ where: { id: input.existingId, agentId: input.agentId,
      AND: [{ config: { path: ['mailboxRouting', 'accountId'], equals: input.accountId } },
        { config: { path: ['createdByUserId'], equals: origin.userId } },
        { config: { path: ['mailboxRouting', 'teamId'], equals: origin.teamId } }] }, select: { id: true, config: true } })
    if (existing) {
      await tx.agentTrigger.update({ where: { id: existing.id }, data: { enabled: true, status: 'active',
        ...(destination ? { targetChannelId: destination.channelId, targetThreadId: destination.threadId } : {}),
        config: { ...(isJsonRecord(existing.config) ? existing.config : {}),
          launchOrigin: origin as unknown as Prisma.InputJsonValue } } })
      return existing.id
    }
  }
  const agent = await tx.agent.findUniqueOrThrow({ where: { id: input.agentId }, select: { agentKind: true } })
  const target = destination ?? (agent.agentKind === 'personal_assistant'
    ? await ensurePersonalAssistantHomeInTransaction(tx, { agentId: input.agentId,
      organizationId: origin.organizationId, teamId: origin.teamId, userId: origin.userId })
    : await resolveAgentConversation(tx, { agentId: input.agentId, organizationId: origin.organizationId,
      teamId: origin.teamId, onBehalfOfUserId: origin.userId }))
  if (!target) throw new Error('Mail routing destination unavailable')
  const trigger = await createAgentTrigger(tx as unknown as PrismaClient, input.agentId, {
    type: 'event', name: 'Mailbox folder action', enabled: true,
    targetChannelId: target.channelId, targetThreadId: target.threadId,
    config: { events: ['comms.email.received'], filter: { connectionId: input.accountId },
      prompt: 'Review the newly arrived email in this exact mailbox and provider folder. Follow existing standing instructions and approval requirements. Do not send automatically without existing permission.' },
  }, { authorUserId: origin.userId, authorUoaIdentity: origin.uoaIdentity, launchOrigin: origin })
  if (!trigger) throw new Error('Mail routing trigger refused')
  await tx.agentTrigger.update({ where: { id: trigger.id }, data: { config: {
    ...(trigger.config as Record<string, Prisma.InputJsonValue>), createdByUserId: origin.userId,
    launchOrigin: origin as unknown as Prisma.InputJsonValue,
    mailboxRouting: { accountId: input.accountId, source: input.source, teamId: origin.teamId },
  } } })
  return trigger.id
}
