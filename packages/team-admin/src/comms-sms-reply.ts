import { humanMayDispatchReply } from './comms-human-reply.js'
import { prepareCommsReplyAgentAuthority } from './comms-reply-agent-authority.js'
import type { Prisma, PrismaClient } from '@prisma/client'
import { PhoneNumberType } from '@nessie/schemas'
import { createHash } from 'node:crypto'
import { OPERATION_RECEIPT_SCOPE, stableStringify, enqueueQueueJob } from '@nessie/db'
import { SMS_FINANCIAL_RECOVERY_TOPIC } from './sms-financial-recovery.js'
import { smsOutboundSegments, type SmsDispatchBinding, type SmsPrepaidAuthority } from './sms-prepaid.js'
import { claimCommsReply } from './comms-reply-admission.js'
import type { CommsReplyClaimInput } from './comms-reply-admission.js'
import { settleCommsReply } from './comms-reply-settlement.js'
import { recoverCommsReply } from './comms-reply-recovery.js'
import { SmsDomainError } from './sms-domain.js'
import { SmsE164, SmsProviderError } from './sms-provider-request.js'
import type { SmsProviderContext } from './sms-provider-request.js'
import { smsSendText } from './sms-provider-messaging.js'
import { settleSmsProviderStatus } from './sms-delivery-settlement.js'

export type CommsSmsReplyInput = Omit<CommsReplyClaimInput, 'endpointId'> & {
  authorize: () => Promise<boolean>
  prepaid?: SmsPrepaidAuthority
}
export type CommsSmsReplyDeps = {
  provider: SmsProviderContext
  publicStatusUrl: string
  /** Verified destination selection/permission, independent of inbound delivery or phone prefix guesses. */
  authorizeDestination: (input: { numberId: string; address: string; countries: string[] }) => Promise<boolean>
  prepaid?: SmsPrepaidAuthority
}

const authorStillSends = async (tx: Prisma.TransactionClient, input: CommsSmsReplyInput, endpointId: string,
  conversation: { assignedUserId: string | null; automationPausedAt: Date | null },
  authority?: (tx: Prisma.TransactionClient) => Promise<boolean>,
): Promise<boolean> => {
  if (input.author.kind === 'person') {
    return humanMayDispatchReply(tx, endpointId, input.author.userId, conversation.assignedUserId)
  }
  if (conversation.assignedUserId || conversation.automationPausedAt) return false
  return authority ? authority(tx) : false
}

/** Exact same Clients claim, fences, takeover, limits and grantor freshness as other providers. */
export const sendCommsSmsReply = async (prisma: PrismaClient, input: CommsSmsReplyInput, deps: CommsSmsReplyDeps) => {
  const previous = await prisma.commsMessage.findUnique({ where: { clientRequestId: input.idempotencyKey } })
  if (previous) {
    if (previous.conversationId !== input.conversationId || previous.streamId !== input.streamId ||
      previous.body !== input.body) {
      throw new SmsDomainError('SEND_KEY_REUSED')
    }
    if (!await input.authorize()) throw new SmsDomainError('REPLY_UNAVAILABLE')
    return { messageId: previous.id, deliveryState: await recoverCommsReply(prisma, input.idempotencyKey) }
  }
  if ([...input.body].length > 1600 || input.body.length === 0) throw new SmsDomainError('MESSAGE_TOO_LONG')
  const stream = await prisma.commsStream.findFirst({ where: {
    id: input.streamId, conversations: { some: { conversationId: input.conversationId } },
    endpoint: { organizationId: input.organizationId, provider: 'sms' },
  }, include: { endpoint: { include: { smsAllocations: { include: {
    number: { include: { application: { select: { numberType: true } } } },
  } } } } } })
  const allocation = stream?.endpoint.smsAllocations[0]
  if (!stream || !allocation || allocation.endedAt || stream.endpoint.status !== 'active'
    || !SmsE164.safeParse(stream.customerAddress).success) {
    throw new SmsDomainError('REPLY_UNAVAILABLE')
  }
  const authority = await prepareCommsReplyAgentAuthority(prisma, input)
  const number = allocation.number
  if (number.status !== 'active' || !number.routingReady || !number.registrationReady || !number.serviceSid
    || number.accountSid !== deps.provider.config.accountSid) throw new SmsDomainError('REPLY_UNAVAILABLE')
  const prepaid = input.prepaid ?? deps.prepaid
  if (!prepaid) throw new SmsDomainError('PREPAID_UNAVAILABLE', 503)
  const acquisition = await prisma.smsOperation.findFirst({ where: { numberId: number.id,
    kind: 'acquire', state: 'succeeded' } })
  if (!acquisition) throw new SmsDomainError('PREPAID_UNAVAILABLE', 503)
  const captured = { dispatchId: input.idempotencyKey, resourceId: acquisition.id,
    numberType: PhoneNumberType.parse(number.application.numberType),
    allocationId: allocation.id, accountSid: number.accountSid,
    from: number.number, to: stream.customerAddress,
    teamId: stream.endpoint.teamId, maxSegments: smsOutboundSegments(input.body, number.smartEncoding),
    grantId: prepaid.grantScope?.grantId ?? null, delegateId: prepaid.grantScope?.delegateId ?? null }
  const binding: SmsDispatchBinding = { ...captured, fingerprint: createHash('sha256').update(stableStringify({
    ...captured, body: input.body, smartEncoding: number.smartEncoding,
  })).digest('hex') }
  const claim = await claimCommsReply(prisma, { ...input, endpointId: stream.endpointId,
    // The caller cannot remove the agent's existing limits.
    ...(input.author.kind === 'agent' ? { limits: { perHour: 8, perDay: 30 } } : {}),
  })
  if (claim === 'changed') throw new SmsDomainError('CONVERSATION_CHANGED')
  if (claim === 'limit') throw new SmsDomainError('REPLY_LIMIT_REACHED')
  const fail = (code: string) => prisma.$transaction((tx) => settleCommsReply(tx, {
    clientRequestId: input.idempotencyKey, deliveryState: 'failed', deliveryErrorCode: code,
  }))
  try {
    if (!await input.authorize() || !await deps.authorizeDestination({
      numberId: number.id, address: stream.customerAddress, countries: number.destinations,
    })) {
      await fail('REPLY_UNAVAILABLE')
      throw new SmsDomainError('REPLY_UNAVAILABLE')
    }
  } catch (error) {
    await fail('REPLY_UNAVAILABLE')
    throw error
  }
  await prisma.$transaction(async (tx) => {
    const operation = await tx.smsOperation.create({ data: { organizationId: input.organizationId, numberId: number.id,
      actorUserId: input.author.kind === 'person' ? input.author.userId : acquisition.actorUserId,
      key: input.idempotencyKey, kind: 'send', state: 'reserving', input: binding } })
    await enqueueQueueJob(tx, { topic: SMS_FINANCIAL_RECOVERY_TOPIC, payload: { operationId: operation.id },
      idempotencyKey: `sms-financial:${operation.id}`, delayMs: 90000, maxAttempts: 24 })
  })
  try {
    await prepaid.reserve(binding)
    const updated = await prisma.smsOperation.updateMany({ where: {
      organizationId: input.organizationId, key: input.idempotencyKey, state: 'reserving',
    }, data: { state: 'reserved' } })
    if (updated.count !== 1) throw new SmsDomainError('PREPAID_SCOPE_CHANGED')
  } catch (error) {
    await prisma.smsOperation.update({ where: { organizationId_key: { organizationId: input.organizationId,
      key: input.idempotencyKey } }, data: { state: 'no_dispatch' } })
    // Keep the authoritative shortage for a later reader; an outage is not evidence of exhausted credit.
    await fail(error instanceof SmsDomainError && error.status === 402
      && error.code === 'BILLING_SMS_INSUFFICIENT_CREDITS' ? error.code : 'PREPAID_UNAVAILABLE')
    throw error
  }
  const admit = (afterFinancialClaim: boolean) => prisma.$transaction(async (tx) => {
    // Number first, then endpoint/stream/conversation: every allocation mutation uses this same order.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`sms-number:${number.id}`}))`
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${stream.endpointId}))`
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${stream.id}))`
    await tx.$queryRaw`SELECT id FROM comms_conversations WHERE id = ${input.conversationId}::uuid FOR UPDATE`
    const operation = await tx.smsOperation.updateMany({ where: { organizationId: input.organizationId,
      key: input.idempotencyKey, state: afterFinancialClaim ? 'claiming' : 'reserved' },
    data: { state: afterFinancialClaim ? 'dispatching' : 'claiming' } })
    if (operation.count !== 1) return false
    const [currentNumber, currentAllocation, currentStream, conversation, message, optOut] = await Promise.all([
      tx.smsNumber.findUnique({ where: { id: number.id } }),
      tx.smsAllocation.findUnique({ where: { id: allocation.id }, include: { endpoint: true } }),
      tx.commsStream.findUnique({ where: { id: stream.id } }),
      tx.commsConversation.findFirst({ where: { id: input.conversationId, organizationId: input.organizationId,
        sendFenceRevision: input.expectedSendFenceRevision } }),
      tx.commsMessage.findUnique({ where: { clientRequestId: input.idempotencyKey } }),
      tx.operationReceipt.findUnique({
        where: {
          scopeKind_scopeId_operationKey: {
            scopeKind: OPERATION_RECEIPT_SCOPE.SMS_OPT_OUT,
            scopeId: number.id,
            operationKey: stream.customerAddress,
          },
        },
        select: { status: true },
      }),
    ])
    if (!currentNumber || currentNumber.status !== 'active' || currentNumber.revision !== number.revision
      || !currentNumber.routingReady || !currentNumber.registrationReady
      || currentAllocation?.endedAt !== null || currentAllocation.endpoint.status !== 'active'
      || currentStream?.sendClaimId !== input.idempotencyKey
      || currentStream.sendClaimFenceRevision !== input.expectedSendFenceRevision
      || currentStream.customerAddress !== binding.to
      || !conversation || message?.deliveryState !== (afterFinancialClaim ? 'dispatching' : 'pending')
      || optOut?.status === 'opted_out'
      || (input.admitOutboxClaim && !await input.admitOutboxClaim(tx, true))
      || !await authorStillSends(tx, input, stream.endpointId, conversation, authority)) {
      await settleCommsReply(tx, { clientRequestId: input.idempotencyKey, deliveryState: 'failed' })
      return false
    }
    if (!afterFinancialClaim) await tx.commsMessage.update({ where: { clientRequestId: input.idempotencyKey }, data: {
      deliveryState: 'dispatching', dispatchedAt: new Date(),
    } })
    return true
  })
  if (!await admit(false)) {
    await prisma.smsOperation.update({ where: { organizationId_key: { organizationId: input.organizationId,
      key: input.idempotencyKey } }, data: { state: 'no_dispatch' } })
    await prepaid.release(binding, null)
    throw new SmsDomainError('REPLY_UNAVAILABLE')
  }
  const financialClaim = await prepaid.claim(binding).catch(async (error: unknown) => {
    await prisma.smsOperation.update({ where: { organizationId_key: {
      organizationId: input.organizationId, key: input.idempotencyKey,
    } }, data: { state: 'uncertain' } })
    await prisma.$transaction((tx) => settleCommsReply(tx, { clientRequestId: input.idempotencyKey,
      deliveryState: 'delivery_unknown', deliveryErrorCode: 'PREPAID_CLAIM_UNKNOWN' }))
    throw error
  })
  if (financialClaim.state !== 'dispatching' || !financialClaim.dispatch_token) {
    await fail('PREPAID_DISPATCH_UNAVAILABLE')
    throw new SmsDomainError('PREPAID_DISPATCH_UNAVAILABLE')
  }
  if (input.admitOutboxClaim) {
    if (!await input.authorize() || !await admit(true)) {
      await fail('REPLY_UNAVAILABLE')
      await prisma.smsOperation.update({ where: { organizationId_key: {
        organizationId: input.organizationId, key: input.idempotencyKey,
      } }, data: { state: 'no_dispatch' } })
      await prepaid.release(binding, financialClaim.dispatch_token)
      throw new SmsDomainError('REPLY_UNAVAILABLE')
    }
  } else await prisma.smsOperation.update({ where: { organizationId_key: {
    organizationId: input.organizationId, key: input.idempotencyKey,
  } }, data: { state: 'dispatching' } })
  let response
  try {
    response = await smsSendText(deps.provider, { from: number.number, to: stream.customerAddress,
      text: input.body, serviceSid: number.serviceSid,
      statusCallback: deps.publicStatusUrl + '?send=' + encodeURIComponent(input.idempotencyKey),
    })
  } catch (error) {
    const uncertain = !(error instanceof SmsProviderError) || error.uncertain
    // Even a rejected request can have a billable provider record. Without a SID, keep the hold uncertain.
    await prisma.smsOperation.update({ where: { organizationId_key: {
      organizationId: input.organizationId, key: input.idempotencyKey,
    } }, data: { state: 'uncertain' } })
    await prisma.$transaction(async (tx) => {
      await settleCommsReply(tx, { clientRequestId: input.idempotencyKey,
        deliveryState: uncertain ? 'delivery_unknown' : 'failed',
        deliveryErrorCode: error instanceof SmsProviderError ? error.code : 'PROVIDER_UNAVAILABLE' })
      if (error instanceof SmsProviderError && error.code === 'TWILIO_21610') {
        const optOutKey = {
          scopeKind: OPERATION_RECEIPT_SCOPE.SMS_OPT_OUT,
          scopeId: number.id,
          operationKey: stream.customerAddress,
        }
        await tx.operationReceipt.upsert({
          where: { scopeKind_scopeId_operationKey: optOutKey },
          create: { ...optOutKey, status: 'opted_out', payload: {} },
          update: { status: 'opted_out' },
        })
      }
    })
    throw new SmsDomainError(uncertain ? 'DELIVERY_UNKNOWN' : 'PROVIDER_REJECTED')
  }
  await prisma.$transaction((tx) => settleSmsProviderStatus(tx, { clientRequestId: input.idempotencyKey,
    accountSid: response.account_sid, messageSid: response.sid, status: response.status,
    ...(response.date_created && Number.isFinite(Date.parse(response.date_created))
      ? { providerCreatedAt: new Date(response.date_created) } : {}),
    errorCode: response.error_code === null ? null : `TWILIO_${response.error_code}`,
  }))
  await prisma.smsOperation.update({ where: { organizationId_key: {
    organizationId: input.organizationId, key: input.idempotencyKey,
  } }, data: { state: 'receipt_pending' } })
  try {
    const settlement = await prepaid.receipt(binding, response.sid)
    if (settlement.state === 'settled') await prisma.smsOperation.update({ where: { organizationId_key: {
      organizationId: input.organizationId, key: input.idempotencyKey,
    } }, data: { state: 'succeeded' } })
  } catch { /* Durable recovery job retries the exact Message SID; provider acceptance remains recorded. */ }
  const message = await prisma.commsMessage.findUniqueOrThrow({ where: { clientRequestId: input.idempotencyKey },
    select: { id: true, deliveryState: true },
  })
  return { messageId: message.id, deliveryState: message.deliveryState }
}
