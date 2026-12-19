import { lockTriggerLaunchRevision, StaleTriggerLaunchError } from '@nessie/db'
import { lockLiveTriggerAgent } from './trigger-fire-commit.js'
import { createHash, randomUUID } from 'node:crypto'
import type { PrismaClient } from '@prisma/client'
import { SmsDomainError } from '@nessie/team-admin'

/** Stable operation namespace distinct from the inbound financial receipt's UUID. */
export const personalSmsInferenceKey = (receiptId: string): string => {
  const hash = createHash('sha256').update(`personal-sms-inference:${receiptId}`).digest('hex')
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-5${hash.slice(13, 16)}-8${hash.slice(17, 20)}-${hash.slice(20, 32)}`
}

/** One use across workers and responder changes. Unknown model completion is never another paid turn. */
export const claimPersonalSmsInference = async (prisma: PrismaClient, input: {
  receiptId: string; organizationId: string; numberId: string; actorUserId: string;
  allocationId: string; agentId: string; threadId: string
  triggerId: string; launchRevision: string; delegateRevision: string
}): Promise<string> => {
  const key = personalSmsInferenceKey(input.receiptId)
  return prisma.$transaction(async tx => {
    if (!await lockLiveTriggerAgent(tx, input.agentId)) {
      throw new StaleTriggerLaunchError('The trigger changed before this delivery could start.')
    }
    await lockTriggerLaunchRevision(tx, input.triggerId, input.launchRevision)
    const deliveryId = randomUUID()
    const claim = await tx.smsOperation.createMany({ data: [{ organizationId: input.organizationId,
      numberId: input.numberId, actorUserId: input.actorUserId, key, kind: 'personal_inference', state: 'claimed',
      input: { receiptId: input.receiptId, allocationId: input.allocationId, agentId: input.agentId,
        threadId: input.threadId, triggerId: input.triggerId, launchRevision: input.launchRevision,
        triggerDeliveryId: deliveryId, delegateRevision: input.delegateRevision },
    }], skipDuplicates: true })
    if (claim.count !== 1) throw new SmsDomainError('PERSONAL_SMS_INFERENCE_UNCERTAIN')
    const deliveredAt = new Date()
    await tx.agentTriggerDelivery.create({ data: { id: deliveryId, triggerId: input.triggerId,
      launchRevision: input.launchRevision, dedupeKey: key, source: 'personal_sms.guest', status: 'delivered',
      deliveredAt, payload: { receiptId: input.receiptId } } })
    await tx.agentTrigger.update({ where: { id: input.triggerId }, data: { lastFiredAt: deliveredAt } })
    return key
  })
}
