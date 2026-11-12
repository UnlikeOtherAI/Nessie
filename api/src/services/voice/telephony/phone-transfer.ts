import type { UoaAssuranceResolver } from '@nessie/runtime'
import { createHash } from 'node:crypto'
import type { PhoneCall, PhoneCallTransfer, PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { BILLING_VOICE_PATHS } from '@unlikeotherai/billing-statement-protocol'
import { z } from 'zod'
import { assertExternalPhoneDestination, domesticVoiceDialingReady, smsDestinationCountry, SmsDomainError,
  twilioControlVoiceCall, twilioReadVoiceCall, type CommsSmsRuntime } from '@nessie/team-admin'
import { createUoaBillingClient, createUoaBillingSubjectBody } from '../../uoa-billing-client.js'
import { phoneBillingGrant, PhoneBillingOperation } from './phone-paid-admission.js'
import { uoaVoiceBilling, VoiceGrantSchema } from './uoa-voice-billing.js'

export const TransferReservation = z.object({ product: z.literal('nessie'), grant_id: z.string(),
  delegate_id: z.string(), from: z.string(), to: z.string(), max_duration_seconds: z.number().int().min(1).max(240),
  media_stream: z.literal(false), quote_id: z.string(), dispatch_id: z.string().uuid(),
  request_fingerprint: z.string(), conversation_id: z.string().uuid(), leg_id: z.string().uuid(),
  call_sid: z.null(), parent_reservation_id: z.string() }).strict()

export const phoneTransferRemaining = (deadline: Date, now = Date.now()) =>
  Math.max(0, Math.floor((deadline.getTime() - now) / 1000) - 5)

export const phoneTransferCallbackUrl = (origin: string, route: 'transfer-connect' | 'transfer-status' | 'transfer-complete',
  transferId: string) => {
  const url = new URL(`/api/voice/telephone/${route}`, origin)
  if (url.protocol !== 'https:') throw new Error('Telephone transfer requires HTTPS')
  url.searchParams.set('transferId', z.string().uuid().parse(transferId))
  return url.toString()
}

export const checkPhoneTransferBinding = async (prisma: PrismaClient, sms: CommsSmsRuntime,
  call: PhoneCall, to: string) => {
  if (!call.providerCallSid || !call.billingReservationId || call.billingState !== 'reserved'
    || call.status !== 'in-progress' || call.endedAt || !call.streamClaimedAt
    || call.accountSid !== sms.provider.config.accountSid) throw new SmsDomainError('VOICE_CALL_NOT_CONNECTED', 409)
  const live = await phoneBillingGrant(prisma, call)
  await assertExternalPhoneDestination(prisma, to)
  if (await smsDestinationCountry(sms.provider, to) !== live.allocation.number.country) {
    throw new SmsDomainError('VOICE_DOMESTIC_ONLY', 400)
  }
  if (to === live.allocation.number.number || !(await domesticVoiceDialingReady(sms.provider,
    live.allocation.number.country))) throw new SmsDomainError('VOICE_TRANSFER_DESTINATION_UNAVAILABLE', 409)
  const provider = await twilioReadVoiceCall(sms.provider, call.providerCallSid)
  if (provider.status !== 'in-progress' || provider.from !== call.fromNumber || provider.to !== call.toNumber) {
    throw new SmsDomainError('VOICE_CALL_NOT_CONNECTED', 409)
  }
  return live
}

/** Only an explicit signed-in manager request creates the scoped human-transfer grant.
 * Claiming the redirect is permanent: a lost provider response never authorizes another dial.
 */
export const requestPhoneTransfer = async (input: { prisma: PrismaClient; sms: CommsSmsRuntime;
  assuranceResolver: UoaAssuranceResolver; actor: AuthorizedActionContext;
  call: PhoneCall; to: string; idempotencyKey: string }) => {
  const { prisma, sms, actor, call, to, idempotencyKey, assuranceResolver } = input
  const subject = actor.actionContext.uoaIdentity?.subject
  if (!subject) throw new SmsDomainError('VOICE_TRANSFER_IDENTITY_REQUIRED', 403)
  const allocation = await prisma.smsAllocation.findUniqueOrThrow({ where: { id: call.allocationId } })
  if (allocation.personalOwnerSub && allocation.personalOwnerSub !== subject) {
    throw new SmsDomainError('VOICE_PERSONAL_OWNER_REQUIRED', 403)
  }
  const prior = await prisma.phoneCallTransfer.findUnique({ where: { callId: call.id } })
  if (prior && (prior.id !== idempotencyKey || prior.toNumber !== to || prior.requestedBySubject !== subject)) {
    throw new SmsDomainError('VOICE_TRANSFER_KEY_REUSED', 409)
  }
  if (prior && prior.state !== 'preparing') return prior
  const live = await checkPhoneTransferBinding(prisma, sms, call, to)
  const operation = await prisma.smsOperation.findUniqueOrThrow({ where: { organizationId_key: {
    organizationId: call.organizationId, key: call.id,
  } } })
  const paid = PhoneBillingOperation.parse(operation.input)
  const startedAt = Math.min(call.answeredAt?.getTime() ?? Infinity, call.streamClaimedAt!.getTime())
  const deadline = new Date(startedAt + paid.maxDurationSeconds * 1000)
  const remaining = phoneTransferRemaining(deadline)
  if (remaining < 15) throw new SmsDomainError('VOICE_TRANSFER_TIME_EXPIRED', 409)
  const fingerprint = createHash('sha256').update(JSON.stringify({ parent: call.id, id: idempotencyKey,
    from: live.allocation.number.number, to, deadline: deadline.toISOString() })).digest('hex')
  let transfer = await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM phone_calls WHERE id = ${call.id}::uuid FOR UPDATE`
    const existing = await tx.phoneCallTransfer.findUnique({ where: { callId: call.id } })
    if (existing) {
      if (existing.id !== idempotencyKey || existing.toNumber !== to || existing.requestedBySubject !== subject) {
        throw new SmsDomainError('VOICE_TRANSFER_KEY_REUSED', 409)
      }
      return existing
    }
    return tx.phoneCallTransfer.create({ data: { id: idempotencyKey, callId: call.id,
      requestedBySubject: subject, fromNumber: live.allocation.number.number, toNumber: to,
      deadline, maxDurationSeconds: remaining, fingerprint } })
  })
  if (transfer.state !== 'preparing') return transfer
  const acquired = await prisma.smsOperation.findFirst({ where: { numberId: live.allocation.numberId,
    kind: 'acquire', state: 'succeeded' } })
  if (!acquired) throw new SmsDomainError('VOICE_BILLING_UNAVAILABLE', 503)
  const human = await createUoaBillingClient(prisma, actor, { assuranceResolver })
  const grant = VoiceGrantSchema.parse(await human.post(BILLING_VOICE_PATHS.grant, {
    ...createUoaBillingSubjectBody(human.subject), idempotency_key: transfer.id,
    number_id: acquired.id, allocation_id: call.allocationId, delegate_id: call.agentId!,
    direction: 'outbound', purpose: 'human_transfer', max_duration_seconds: transfer.maxDurationSeconds,
    max_concurrent_calls: 1, destinations: [to],
  }))
  if (grant.state !== 'active' || grant.purpose !== 'human_transfer' || grant.direction !== 'outbound'
    || grant.number_id !== acquired.id || grant.allocation_id !== call.allocationId
    || grant.delegate_id !== call.agentId || grant.destinations.length !== 1 || grant.destinations[0] !== to
    || grant.max_duration_seconds !== transfer.maxDurationSeconds || grant.max_concurrent_calls !== 1) {
    throw new Error('Telephone transfer grant mismatch')
  }
  transfer = await prisma.phoneCallTransfer.update({ where: { id: transfer.id }, data: { grantId: grant.id } })
  const billing = uoaVoiceBilling()
  let reservationRequest = transfer.reservationRequest ? TransferReservation.parse(transfer.reservationRequest) : null
  if (!reservationRequest) {
    const quoteInput = { product: 'nessie' as const, grant_id: grant.id, delegate_id: call.agentId!,
      from: transfer.fromNumber, to, max_duration_seconds: transfer.maxDurationSeconds, media_stream: false as const }
    const quote = await billing.quote(quoteInput)
    if (quote.direction !== 'outbound') throw new Error('Telephone transfer quote mismatch')
    const proposed = TransferReservation.parse({ ...quoteInput, quote_id: quote.id,
      dispatch_id: transfer.id, request_fingerprint: transfer.fingerprint, conversation_id: call.id,
      leg_id: transfer.id, call_sid: null, parent_reservation_id: call.billingReservationId })
    reservationRequest = await prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM phone_calls WHERE id = ${call.id}::uuid FOR UPDATE`
      const current = await tx.phoneCallTransfer.findUniqueOrThrow({ where: { id: transfer.id } })
      if (current.reservationRequest) return TransferReservation.parse(current.reservationRequest)
      await tx.phoneCallTransfer.update({ where: { id: transfer.id }, data: { reservationRequest: proposed } })
      return proposed
    })
  }
  const reservation = await billing.reserve(reservationRequest)
  if (reservation.state !== 'reserved' || reservation.call_sid !== null
    || reservation.max_duration_seconds !== transfer.maxDurationSeconds) throw new Error('Telephone transfer hold unavailable')
  await prisma.phoneCallTransfer.update({ where: { id: transfer.id }, data: {
    reservationId: reservation.reservation_id, billingState: 'reserved' } })
  await checkPhoneTransferBinding(prisma, sms, await prisma.phoneCall.findUniqueOrThrow({ where: { id: call.id } }), to)
  if (phoneTransferRemaining(transfer.deadline) < 10) throw new SmsDomainError('VOICE_TRANSFER_TIME_EXPIRED', 409)
  const claimed = await prisma.phoneCallTransfer.updateMany({ where: { id: transfer.id, state: 'preparing' },
    data: { state: 'claiming' } })
  if (!claimed.count) return prisma.phoneCallTransfer.findUniqueOrThrow({ where: { id: transfer.id } })
  try {
    const claim = await billing.claim({ product: 'nessie', dispatch_id: transfer.id,
      request_fingerprint: transfer.fingerprint })
    if (claim.state !== 'dispatching' || !claim.dispatch_token) throw new Error('Telephone transfer claim unavailable')
    await prisma.phoneCallTransfer.update({ where: { id: transfer.id }, data: { state: 'redirecting' } })
    const redirected = await twilioControlVoiceCall(sms.provider, { sid: call.providerCallSid!, action: 'transfer',
      publicOrigin: new URL(sms.publicInboundUrl).origin, maxDurationSeconds: paid.maxDurationSeconds,
      transferUrl: phoneTransferCallbackUrl(sms.publicInboundUrl, 'transfer-connect', transfer.id) })
    if (redirected.from !== call.fromNumber || redirected.to !== call.toNumber) throw new Error('Telephone transfer leg changed')
  } catch {
    await prisma.phoneCallTransfer.updateMany({ where: { id: transfer.id, state: { in: ['claiming', 'redirecting'] } },
      data: { state: 'uncertain' } })
  }
  return prisma.phoneCallTransfer.findUniqueOrThrow({ where: { id: transfer.id } })
}

export const publicPhoneTransfer = (transfer: PhoneCallTransfer) => ({ id: transfer.id,
  to: transfer.toNumber, state: transfer.state, status: transfer.providerStatus,
  billingState: transfer.billingState, deadline: transfer.deadline, createdAt: transfer.createdAt })
