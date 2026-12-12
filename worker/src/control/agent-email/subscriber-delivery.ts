import type { PrismaClient } from '@prisma/client'
import { normalizeOutboundAddress } from '@nessie/agent-mail'
import { EMAIL_SUBSCRIBERS_SEND_TOOL_ID, type HumanAuthorityAdmission } from '@nessie/runtime'
import type { SubscriberEmailBinding } from '@nessie/schemas'

import { resolveSubscriberRecipients } from './subscriber-recipients.js'

/**
 * A queued copy of an agent's subscriber email, checked again at the provider
 * boundary (docs/standards/agent-email-subscribers.md → "Sending"): the person
 * it goes to still has the switch on, is still an active member of the team at
 * the same address in the live roster, it goes to them alone, it was written by
 * a run of this agent, and a send a person approved still carries that consumed
 * approval. Anything else is refused and the copy is cancelled; a roster that
 * cannot be read now defers the copy instead.
 */
export const assertSubscriberEmailDelivery = async (prisma: PrismaClient, message: {
  approvalId: string | null; ccAddresses: unknown; bccAddresses: unknown; mailboxId: string
  sentByRunId: string | null; toAddresses: unknown
}, binding: SubscriberEmailBinding,
deps: { humanAuthorityAdmission?: HumanAuthorityAdmission } = {}): Promise<void> => {
  const list = (value: unknown) => (Array.isArray(value) ? value : [])
  const to = list(message.toAddresses)
  if (!message.sentByRunId || to.length !== 1
    || list(message.ccAddresses).length || list(message.bccAddresses).length
    || message.approvalId !== binding.approvalId) throw new Error('A subscriber email changed after it was queued.')
  const [mailbox, subscription, run] = await Promise.all([
    prisma.agentMailbox.findUnique({ select: { agentId: true, createdByUserId: true, id: true, inferenceOrigin: true,
      organizationId: true, principalUserId: true, teamId: true }, where: { id: message.mailboxId } }),
    prisma.operationReceipt.findUnique({
      select: { scopeKind: true, scopeId: true, status: true, operationKey: true },
      where: { id: binding.subscriptionId },
    }),
    prisma.run.findUnique({ select: { agentId: true }, where: { id: message.sentByRunId } }),
  ])
  if (!mailbox || mailbox.principalUserId !== null || mailbox.agentId !== binding.agentId
    || run?.agentId !== binding.agentId) throw new Error('A subscriber email is not this agent\'s.')
  if (!subscription || subscription.scopeKind !== 'agent_email_subscription'
    || subscription.scopeId !== binding.agentId || subscription.operationKey !== binding.userId
    || subscription.status !== mailbox.teamId) throw new Error('Its recipient switched these emails off.')
  if (binding.approvalId && !await prisma.approvalRequest.count({ where: { id: binding.approvalId,
    proofConsumedAt: { not: null }, status: 'approved', toolName: EMAIL_SUBSCRIBERS_SEND_TOOL_ID } })) {
    throw new Error('The approval of this subscriber email is gone.')
  }
  // The roster read at queueing, read again: somebody who has left the team, or whose address there changed,
  // gets nothing. A roster that cannot be read throws a deferral, so the copy waits rather than going out.
  const address = typeof to[0] === 'string' ? normalizeOutboundAddress(to[0]) : null
  const recipients = await resolveSubscriberRecipients(prisma, mailbox, deps.humanAuthorityAdmission)
  if (!address || !recipients.some((recipient) => recipient.subscriptionId === binding.subscriptionId
    && recipient.userId === binding.userId && recipient.email === address)) {
    throw new Error('Its recipient is no longer in the team at this address.')
  }
}
