import type { PrismaClient } from '@prisma/client'
import { readMailboxExecutionAuthority } from '../../control/agent-email/authority.js'
import { mailboxInstructions } from '../../control/agent-email/instructions.js'
import type { RunExecuteJobPayload } from '@nessie/schemas'
import type { RunContext } from './types.js'

/** Spam/revocation can win after Jev and before a queued main agent claims its run. */
export const revalidateEmailRunAdmission = async (
  prisma: PrismaClient, context: RunContext,
  payload: Pick<RunExecuteJobPayload, 'actorContext' | 'messageId'>,
): Promise<'admitted' | 'cancelled'> => {
  const trigger = await prisma.message.findUnique({ where: { id: payload.messageId },
    select: { metadata: true, deletedAt: true } })
  const metadata = trigger?.metadata
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata) || !('emailInbound' in metadata)) {
    return 'admitted'
  }
  const reference = metadata.emailInbound
  if (trigger.deletedAt || !reference || typeof reference !== 'object' || Array.isArray(reference)
    || typeof reference.messageId !== 'string' || typeof reference.mailboxId !== 'string') return 'cancelled'
  if ('deliveryId' in reference) {
    if (typeof reference.deliveryId !== 'string' || reference.deliveryId !== context.run.triggerDeliveryId) {
      return 'cancelled'
    }
    const delivery = await prisma.agentTriggerDelivery.findFirst({ where: {
      id: reference.deliveryId, triggerId: context.run.triggerId ?? undefined,
      source: 'agent-mail', status: 'delivered', dedupeKey: reference.messageId,
      run: { id: context.run.id },
      trigger: { admittedMailboxId: reference.mailboxId, agentId: context.agent.id,
        targetChannelId: context.channel.id, enabled: true, status: 'active' },
    }, select: { id: true } })
    if (!delivery) return 'cancelled'
  }
  const source = await prisma.emailMessage.findFirst({ where: {
    id: reference.messageId, mailboxId: reference.mailboxId, folder: 'inbox', deletedAt: null,
    mailbox: { agentId: context.agent.id, organizationId: context.channel.organizationId,
      teamId: payload.actorContext.tenant.teamId ?? '', enabled: true,
      status: 'active', retiredAt: null, deletedAt: null },
    processing: { admissionState: 'admitted' },
  }, select: { mailboxId: true,
    processing: { select: { admissionDecision: true, authorizationOrigin: true } },
    mailbox: { select: { inferenceOrigin: true, incomingInstructions: true,
      agent: { select: { systemPrompt: true } } } },
  } })
  const decision = source?.processing?.admissionDecision
  if (!source || !decision || typeof decision !== 'object' || Array.isArray(decision)
    || decision.instruction !== mailboxInstructions(source.mailbox)
    || JSON.stringify(source.processing?.authorizationOrigin) !== JSON.stringify(source.mailbox.inferenceOrigin)) {
    return 'cancelled'
  }
  const userId = payload.actorContext.actionContext.effectiveUserId
  if (!userId) return 'cancelled'
  return await readMailboxExecutionAuthority(prisma, { mailboxId: source.mailboxId,
    organizationId: context.channel.organizationId, teamId: payload.actorContext.tenant.teamId ?? null,
    userId, uoaIdentity: payload.actorContext.actionContext.uoaIdentity },
    { actorContext: payload.actorContext }) ? 'admitted' : 'cancelled'
}
