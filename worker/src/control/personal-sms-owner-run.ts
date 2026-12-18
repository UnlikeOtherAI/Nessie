import type { PrismaClient } from '@prisma/client'
import { lockTriggerLaunchRevision } from '@nessie/db'
import { QueueRetryAfterError, canUserReadDisclosureBasis } from '@nessie/runtime'
import { SmsDomainError } from '@nessie/team-admin'
import { lockThreadRunSlot, isThreadRunSlotBusy } from '../run/thread-serialization.js'
import { buildAgentActorContext, startAgentRun } from './agent-run-start.js'
import { captureClientsReplyBillingOrigin } from './clients-reply-billing.js'
import { lockLiveTriggerAgent } from './trigger-fire-commit.js'
import { personalSmsInferenceKey } from './personal-sms-inference.js'

export const PERSONAL_SMS_OWNER_PURPOSE = 'personal_sms.owner'
export const PERSONAL_SMS_REPLY_LIFETIME_MS = 24 * 60 * 60_000

/** Ordinary PA execution owns tools, memory, approvals and crash recovery; SMS owns only delivery. */
export const personalSmsOwnerRunReply = async (prisma: PrismaClient, input: {
  receiptId: string; receivedAt: Date; organizationId: string; teamId: string; numberId: string
  allocationId: string; agentId: string; channelId: string; threadId: string; messageId: string
  ownerSubject: string; ownerTokenVersion: number; ownerUserId: string; grantorUserId: string; projectId: string | null
  delegateRevision: string; delegateId: string; endpointId: string; triggerId: string; launchRevision: string
}) => {
  const expiresAt = new Date(input.receivedAt.getTime() + PERSONAL_SMS_REPLY_LIFETIME_MS)
  if (Date.now() >= expiresAt.getTime()) throw new SmsDomainError('PERSONAL_SMS_REPLY_EXPIRED')
  const owner = await captureClientsReplyBillingOrigin(prisma, { organizationId: input.organizationId,
    teamId: input.teamId, grantorUserId: input.ownerUserId })
  if (!owner?.uoaIdentity || owner.uoaIdentity.subject !== input.ownerSubject
    || owner.uoaIdentity.tokenVersion !== input.ownerTokenVersion) {
    throw new SmsDomainError('PERSONAL_SMS_OWNER_AUTHORITY_UNAVAILABLE')
  }
  const key = personalSmsInferenceKey(input.receiptId)
  const runId = await prisma.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${input.endpointId}))`
    const prior = await tx.smsOperation.findUnique({ where: { organizationId_key: {
      organizationId: input.organizationId, key } } })
    if (prior) {
      const saved = prior.input as Record<string, unknown>
      if (saved.agentId !== input.agentId || saved.threadId !== input.threadId
        || saved.delegateRevision !== input.delegateRevision
        || saved.allocationId !== input.allocationId || typeof saved.runId !== 'string') {
        throw new SmsDomainError('PERSONAL_SMS_BINDING_CHANGED')
      }
      return saved.runId
    }
    if (Date.now() - input.receivedAt.getTime() > 5 * 60_000) {
      throw new SmsDomainError('PERSONAL_SMS_ADMISSION_EXPIRED')
    }
    const allocation = await tx.smsAllocation.findFirst({
      where: { id: input.allocationId, endpointId: input.endpointId, numberId: input.numberId,
        endedAt: null, messagingSharedAt: null, personalOwnerSub: input.ownerSubject },
      select: { id: true },
    })
    if (!allocation) throw new SmsDomainError('PERSONAL_SMS_BINDING_CHANGED')
    const delegate = await tx.commsEndpointAgentAccess.findFirst({
      where: { id: input.delegateId, endpointId: input.endpointId, organizationId: input.organizationId,
        agentId: input.agentId, grantedByUserId: input.grantorUserId, mode: 'auto',
        updatedAt: new Date(input.delegateRevision) },
      select: { personalSmsTrigger: { select: { id: true, enabled: true, status: true } } },
    })
    const trigger = delegate?.personalSmsTrigger
    if (!trigger?.enabled || trigger.status !== 'active' || trigger.id !== input.triggerId) {
      throw new SmsDomainError('PERSONAL_SMS_BINDING_CHANGED')
    }
    await lockThreadRunSlot(tx, input)
    if (!await lockLiveTriggerAgent(tx, input.agentId)) throw new SmsDomainError('PERSONAL_SMS_BINDING_CHANGED')
    await lockTriggerLaunchRevision(tx, trigger.id, input.launchRevision)
    const counts = await Promise.all([60 * 60_000, 24 * 60 * 60_000].map(window => tx.message.count({
      where: { threadId: input.threadId, role: 'user', clientMessageId: { startsWith: 'personal-sms:' },
        createdAt: { gte: new Date(Date.now() - window) } } })))
    if (counts[0]! > 8 || counts[1]! > 30) throw new SmsDomainError('PERSONAL_SMS_RATE_LIMITED')
    if (await isThreadRunSlotBusy(tx, input)) return null
    const actorContext = buildAgentActorContext({ ...input,
      effectiveUserId: input.ownerUserId, uoaIdentity: owner.uoaIdentity,
      source: PERSONAL_SMS_OWNER_PURPOSE })
    const deliveredAt = new Date()
    const delivery = await tx.agentTriggerDelivery.create({ data: {
      triggerId: trigger.id, launchRevision: input.launchRevision, dedupeKey: key, source: PERSONAL_SMS_OWNER_PURPOSE,
      status: 'delivered', deliveredAt,
    }, select: { id: true } })
    await tx.agentTrigger.update({ where: { id: trigger.id }, data: { lastFiredAt: deliveredAt } })
    const run = await startAgentRun(tx, { ...input, actorContext,
      triggerId: trigger.id, triggerDeliveryId: delivery.id,
      purpose: 'Reply to the owner’s verified personal SMS' })
    await tx.smsOperation.create({ data: { organizationId: input.organizationId, key,
      numberId: input.numberId, actorUserId: input.grantorUserId, kind: 'personal_inference', state: 'claimed',
      input: { receiptId: input.receiptId, allocationId: input.allocationId,
        agentId: input.agentId, threadId: input.threadId, runId: run.runId,
        delegateRevision: input.delegateRevision } } })
    return run.runId
  })
  if (runId) {
    const run = await prisma.run.findUniqueOrThrow({ where: { id: runId },
      select: { status: true, checkpoint: { select: { consumedByRunId: true } },
        triggerDelivery: { select: { triggerId: true, launchRevision: true } } } })
    if (run.triggerDelivery?.triggerId !== input.triggerId
      || run.triggerDelivery.launchRevision !== input.launchRevision) {
      throw new SmsDomainError('PERSONAL_SMS_BINDING_CHANGED')
    }
    if (run.checkpoint?.consumedByRunId) {
      throw new QueueRetryAfterError('Waiting for the personal SMS continuation', 1000,
        { reason: 'personal_sms_run', expiresAt })
    }
    if (run.status === 'completed') {
      const reply = await prisma.message.findUnique({ where: { threadId_clientMessageId: {
        threadId: input.threadId, clientMessageId: `run-reply:${runId}` } },
      include: { basisScopes: true, disclosureSources: true } })
      if (!reply || reply.role !== 'assistant' || !reply.content.trim() || [...reply.content].length > 1600) {
        throw new SmsDomainError('PERSONAL_SMS_RESPONSE_UNAVAILABLE')
      }
      if (!await canUserReadDisclosureBasis(prisma, { organizationId: input.organizationId,
        channelId: input.channelId, agentId: reply.agentId, messageId: reply.id,
        basis: reply.basisScopes, disclosureSources: reply.disclosureSources,
        userId: input.ownerUserId, uoaIdentity: owner.uoaIdentity, allowStoredUoaIdentity: true })) {
        throw new SmsDomainError('PERSONAL_SMS_REPLY_WITHHELD')
      }
      await prisma.smsOperation.update({ where: { organizationId_key: {
        organizationId: input.organizationId, key } }, data: { state: 'succeeded' } })
      return reply
    }
    if (run.status === 'failed' || run.status === 'cancelled') {
      throw new SmsDomainError('PERSONAL_SMS_RUN_STOPPED')
    }
  }
  throw new QueueRetryAfterError('Waiting for the personal SMS run', 15_000,
    { reason: 'personal_sms_run', expiresAt })
}
