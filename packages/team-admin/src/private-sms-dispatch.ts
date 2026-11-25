import { PhoneNumberType } from '@nessie/schemas'
import { createHash } from 'node:crypto'
import type { PrismaClient } from '@prisma/client'
import { enqueueQueueJob, stableStringify } from '@nessie/db'
import { SmsDomainError } from './sms-domain.js'
import { SMS_FINANCIAL_RECOVERY_TOPIC } from './sms-financial-recovery.js'
import { smsOutboundSegments, type SmsDispatchBinding, type SmsPrepaidAuthority } from './sms-prepaid.js'
import { SmsProviderError, type SmsProviderContext } from './sms-provider-request.js'
import { smsSendText } from './sms-provider-messaging.js'

/** Private SMS delivery uses the same durable prepaid protocol without a Clients conversation. */
export const sendPrivateSms = async (input: {
  prisma: PrismaClient
  provider: SmsProviderContext
  prepaid: SmsPrepaidAuthority
  organizationId: string
  teamId: string
  actorUserId: string | null
  kind: 'profile_verification' | 'call_proof_verification' | 'personal_reply'
  numberId: string
  destination: string
  body: string
  dispatchId: string
  authorizeDestination: () => Promise<boolean>
}): Promise<void> => {
  const { prisma } = input
  if (!input.body || [...input.body].length > 1600) throw new SmsDomainError('MESSAGE_TOO_LONG', 400)
  const previous = await prisma.smsOperation.findUnique({ where: { organizationId_key: {
    organizationId: input.organizationId, key: input.dispatchId,
  } } })
  const number = await prisma.smsNumber.findFirst({ where: {
    id: input.numberId, organizationId: input.organizationId, status: 'active',
    accountSid: input.provider.config.accountSid,
    allocations: { some: { endedAt: null, endpoint: { teamId: input.teamId, status: 'active' } } },
  }, include: { application: { select: { numberType: true } },
    allocations: { where: { endedAt: null }, include: { endpoint: true } } } })
  const allocation = number?.allocations[0]
  if (!number || !allocation || number.allocations.length !== 1
    || allocation.endpoint.teamId !== input.teamId || !number.serviceSid
    || !number.routingReady || !number.registrationReady) {
    throw new SmsDomainError('VERIFICATION_SENDER_UNAVAILABLE')
  }
  const acquisition = await prisma.smsOperation.findFirst({ where: {
    numberId: number.id, kind: 'acquire', state: 'succeeded',
  }, select: { id: true } })
  if (!acquisition) throw new SmsDomainError('PREPAID_UNAVAILABLE', 503)
  const body = input.body
  const captured = { dispatchId: input.dispatchId, resourceId: acquisition.id,
    allocationId: allocation.id, accountSid: number.accountSid, from: number.number,
    to: input.destination, teamId: input.teamId,
    maxSegments: smsOutboundSegments(body, number.smartEncoding),
    grantId: input.prepaid.grantScope?.grantId ?? null, delegateId: input.prepaid.grantScope?.delegateId ?? null }
  // Legacy private operations hashed the same physical binding without the rental class.
  const numberType = PhoneNumberType.parse(number.application.numberType)
  const legacy = previous && typeof previous.input === 'object' && previous.input !== null
    && !('numberType' in previous.input) && numberType === 'mobile'
  const binding: SmsDispatchBinding = { ...captured, numberType,
    fingerprint: createHash('sha256').update(stableStringify({ ...captured, ...(legacy ? {} : { numberType }), body,
      smartEncoding: number.smartEncoding })).digest('hex') }
  if (previous) {
    const captured = previous.input as Record<string, unknown>
    if (previous.kind !== input.kind || captured.fingerprint !== binding.fingerprint) {
      throw new SmsDomainError('OPERATION_KEY_REUSED')
    }
    if ((previous.state === 'succeeded' || previous.state === 'receipt_pending')
      && typeof captured.providerMessageId === 'string') return
    // A durable dispatch claim must never be replayed after provider uncertainty.
    throw new SmsDomainError('DELIVERY_UNKNOWN', 503)
  }
  if (!await input.authorizeDestination()) throw new SmsDomainError('VERIFICATION_SENDER_UNAVAILABLE')
  // Only the financial binding is durable. Neither the six digits nor the SMS body enters the database.
  await prisma.$transaction(async (tx) => {
    const operation = await tx.smsOperation.create({ data: {
      organizationId: input.organizationId, numberId: number.id, actorUserId: input.actorUserId,
      key: input.dispatchId, kind: input.kind, state: 'reserving', input: binding,
    } })
    await enqueueQueueJob(tx, { topic: SMS_FINANCIAL_RECOVERY_TOPIC,
      payload: { operationId: operation.id }, idempotencyKey: `sms-financial:${operation.id}`,
      delayMs: 90_000, maxAttempts: 24 })
  })
  try {
    await input.prepaid.reserve(binding)
    const changed = await prisma.smsOperation.updateMany({ where: { organizationId: input.organizationId,
      key: input.dispatchId, state: 'reserving' }, data: { state: 'reserved' } })
    if (changed.count !== 1) throw new SmsDomainError('PREPAID_SCOPE_CHANGED')
  } catch (error) {
    await prisma.smsOperation.updateMany({ where: { organizationId: input.organizationId,
      key: input.dispatchId, state: { in: ['reserving', 'reserved'] } }, data: { state: 'no_dispatch' } })
    throw error
  }
  const admitted = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`sms-number:${number.id}`}))`
    const operation = await tx.smsOperation.updateMany({ where: { organizationId: input.organizationId,
      key: input.dispatchId, state: 'reserved' }, data: { state: 'claiming' } })
    if (operation.count !== 1) return false
    const current = await tx.smsNumber.findUnique({ where: { id: number.id }, include: {
      allocations: { where: { endedAt: null }, include: { endpoint: true } },
      optOuts: { where: { address: input.destination, optedOut: true }, take: 1 },
    } })
    const activeAllocation = current?.allocations[0]
    return Boolean(current && current.revision === number.revision && current.status === 'active'
      && current.accountSid === number.accountSid && current.serviceSid === number.serviceSid
      && current.allocations.length === 1 && activeAllocation && activeAllocation.id === allocation.id
      && activeAllocation.endpoint.status === 'active'
      && activeAllocation.endpoint.teamId === input.teamId && current.optOuts.length === 0)
  })
  if (!admitted) {
    await prisma.smsOperation.update({ where: { organizationId_key: {
      organizationId: input.organizationId, key: input.dispatchId,
    } }, data: { state: 'no_dispatch' } })
    await input.prepaid.release(binding, null)
    throw new SmsDomainError('VERIFICATION_SENDER_UNAVAILABLE')
  }
  const ready = await input.authorizeDestination().catch(() => false)
  if (!ready) {
    await prisma.smsOperation.update({ where: { organizationId_key: {
      organizationId: input.organizationId, key: input.dispatchId,
    } }, data: { state: 'no_dispatch' } })
    await input.prepaid.release(binding, null)
    throw new SmsDomainError('VERIFICATION_SENDER_UNAVAILABLE')
  }
  let claim
  try { claim = await input.prepaid.claim(binding) } catch {
    await prisma.smsOperation.update({ where: { organizationId_key: {
      organizationId: input.organizationId, key: input.dispatchId,
    } }, data: { state: 'uncertain' } })
    throw new SmsDomainError('PREPAID_DISPATCH_UNAVAILABLE', 503)
  }
  if (claim.state !== 'dispatching' || !claim.dispatch_token) {
    await prisma.smsOperation.update({ where: { organizationId_key: {
      organizationId: input.organizationId, key: input.dispatchId,
    } }, data: { state: 'no_dispatch' } })
    await input.prepaid.release(binding, claim.dispatch_token)
    throw new SmsDomainError('PREPAID_DISPATCH_UNAVAILABLE', 503)
  }
  await prisma.smsOperation.update({ where: { organizationId_key: {
    organizationId: input.organizationId, key: input.dispatchId,
  } }, data: { state: 'dispatching' } })
  let message
  try {
    message = await smsSendText(input.provider, { from: number.number, to: input.destination,
      text: body, serviceSid: number.serviceSid })
  } catch (error) {
    await prisma.smsOperation.update({ where: { organizationId_key: {
      organizationId: input.organizationId, key: input.dispatchId,
    } }, data: { state: 'uncertain',
      errorCode: error instanceof SmsProviderError ? error.code : 'PROVIDER_UNAVAILABLE' } })
    throw new SmsDomainError(error instanceof SmsProviderError && !error.uncertain
      ? 'PROVIDER_REJECTED' : 'DELIVERY_UNKNOWN', 503)
  }
  await prisma.smsOperation.update({ where: { organizationId_key: {
    organizationId: input.organizationId, key: input.dispatchId,
  } }, data: { state: 'receipt_pending', input: { ...binding, providerMessageId: message.sid } } })
  try {
    const result = await input.prepaid.receipt(binding, message.sid)
    if (result.state === 'settled') await prisma.smsOperation.update({ where: { organizationId_key: {
      organizationId: input.organizationId, key: input.dispatchId,
    } }, data: { state: 'succeeded' } })
  } catch { /* A durable recovery job retries this exact provider message SID. */ }
}
