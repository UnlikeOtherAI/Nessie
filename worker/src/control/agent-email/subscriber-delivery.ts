import type { PrismaClient } from '@prisma/client'
import { EMAIL_SUBSCRIBERS_SEND_TOOL_ID } from '@nessie/runtime'
import type { SubscriberEmailBinding } from '@nessie/schemas'

/**
 * A queued copy of an agent's subscriber email, checked again at the provider
 * boundary (docs/standards/agent-email-subscribers.md → "Sending"): the person
 * it goes to still has the switch on, it goes to them alone, it was written by
 * a run of this agent, and a send a person approved still carries that
 * consumed approval. Anything else is refused and the copy is cancelled.
 */
export const assertSubscriberEmailDelivery = async (prisma: PrismaClient, message: {
  approvalId: string | null; ccAddresses: unknown; bccAddresses: unknown; mailboxId: string
  sentByRunId: string | null; toAddresses: unknown
}, binding: SubscriberEmailBinding): Promise<void> => {
  const list = (value: unknown) => (Array.isArray(value) ? value : [])
  if (!message.sentByRunId || list(message.toAddresses).length !== 1
    || list(message.ccAddresses).length || list(message.bccAddresses).length
    || message.approvalId !== binding.approvalId) throw new Error('A subscriber email changed after it was queued.')
  const [mailbox, subscription, run] = await Promise.all([
    prisma.agentMailbox.findUnique({ select: { agentId: true, principalUserId: true, teamId: true },
      where: { id: message.mailboxId } }),
    prisma.agentEmailSubscription.findUnique({ select: { agentId: true, teamId: true, userId: true },
      where: { id: binding.subscriptionId } }),
    prisma.run.findUnique({ select: { agentId: true }, where: { id: message.sentByRunId } }),
  ])
  if (!mailbox || mailbox.principalUserId !== null || mailbox.agentId !== binding.agentId
    || run?.agentId !== binding.agentId) throw new Error('A subscriber email is not this agent\'s.')
  if (!subscription || subscription.agentId !== binding.agentId || subscription.userId !== binding.userId
    || subscription.teamId !== mailbox.teamId) throw new Error('Its recipient switched these emails off.')
  if (binding.approvalId && !await prisma.approvalRequest.count({ where: { id: binding.approvalId,
    proofConsumedAt: { not: null }, status: 'approved', toolName: EMAIL_SUBSCRIBERS_SEND_TOOL_ID } })) {
    throw new Error('The approval of this subscriber email is gone.')
  }
}
