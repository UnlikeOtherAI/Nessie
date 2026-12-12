import { createHash } from 'node:crypto'
import { Prisma, type PhoneCall, type PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { BILLING_VOICE_PATHS } from '@unlikeotherai/billing-statement-protocol'
import { z } from 'zod'
import { assertExternalPhoneDestination, domesticVoiceDialingReady, smsDestinationCountry, SmsDomainError,
  twilioControlVoiceCall, twilioReadVoiceCall, type CommsSmsRuntime } from '@nessie/team-admin'
import { createUoaBillingClient, createUoaBillingSubjectBody } from '../../uoa-billing-client.js'
import { phoneBillingGrant, PhoneBillingOperation } from './phone-paid-admission.js'
import { uoaVoiceBilling, VoiceGrantSchema } from './uoa-voice-billing.js'
import { PHONE_CALL_MAX_SECONDS } from './phone-voice-grants.js'

export type PhoneCallTransferRow = {
  id: string
  callId: string
  requestedBySubject: string
  fromNumber: string
  toNumber: string
  deadline: Date
  maxDurationSeconds: number
  fingerprint: string
  state: string
  grantId: string | null
  reservationId: string | null
  reservationRequest: Prisma.JsonValue | null
  providerCallSid: string | null
  providerStatus: string | null
  lastProviderSequence: number
  billingState: string
  durationSeconds: number | null
  consumedCredits: Prisma.Decimal | null
  grantRevokedAt: Date | null
  createdAt: Date
  updatedAt: Date
}

export const parsePhoneCallTransfer = (value: unknown): PhoneCallTransferRow | null => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const p = value as Record<string, unknown>
  if (typeof p.id !== 'string' || typeof p.callId !== 'string') return null
  return {
    id: p.id,
    callId: p.callId,
    requestedBySubject: String(p.requestedBySubject ?? ''),
    fromNumber: String(p.fromNumber ?? ''),
    toNumber: String(p.toNumber ?? ''),
    deadline: typeof p.deadline === 'string' ? new Date(p.deadline) : new Date(0),
    maxDurationSeconds: typeof p.maxDurationSeconds === 'number' ? p.maxDurationSeconds : 0,
    fingerprint: String(p.fingerprint ?? ''),
    state: typeof p.state === 'string' ? p.state : 'preparing',
    grantId: typeof p.grantId === 'string' ? p.grantId : null,
    reservationId: typeof p.reservationId === 'string' ? p.reservationId : null,
    reservationRequest: (p.reservationRequest ?? null) as Prisma.JsonValue | null,
    providerCallSid: typeof p.providerCallSid === 'string' ? p.providerCallSid : null,
    providerStatus: typeof p.providerStatus === 'string' ? p.providerStatus : null,
    lastProviderSequence: typeof p.lastProviderSequence === 'number' ? p.lastProviderSequence : -1,
    billingState: typeof p.billingState === 'string' ? p.billingState : 'unreserved',
    durationSeconds: typeof p.durationSeconds === 'number' ? p.durationSeconds : null,
    consumedCredits: typeof p.consumedCredits === 'string' ? new Prisma.Decimal(p.consumedCredits) : null,
    grantRevokedAt: typeof p.grantRevokedAt === 'string' ? new Date(p.grantRevokedAt) : null,
    createdAt: typeof p.createdAt === 'string' ? new Date(p.createdAt) : new Date(0),
    updatedAt: typeof p.updatedAt === 'string' ? new Date(p.updatedAt) : new Date(0),
  }
}

export const phoneTransferColumns = (row: PhoneCallTransferRow) => ({
  transferId: row.id,
  transferReservationId: row.reservationId,
  transferProviderCallSid: row.providerCallSid,
  transferBillingState: row.billingState,
  transferUpdatedAt: row.updatedAt,
  transfer: {
    id: row.id,
    callId: row.callId,
    requestedBySubject: row.requestedBySubject,
    fromNumber: row.fromNumber,
    toNumber: row.toNumber,
    deadline: row.deadline.toISOString(),
    maxDurationSeconds: row.maxDurationSeconds,
    fingerprint: row.fingerprint,
    state: row.state,
    grantId: row.grantId,
    reservationId: row.reservationId,
    reservationRequest: row.reservationRequest,
    providerCallSid: row.providerCallSid,
    providerStatus: row.providerStatus,
    lastProviderSequence: row.lastProviderSequence,
    billingState: row.billingState,
    durationSeconds: row.durationSeconds,
    consumedCredits: row.consumedCredits?.toString() ?? null,
    grantRevokedAt: row.grantRevokedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  } as unknown as Prisma.InputJsonValue,
})

export const updatePhoneTransfer = async (
  prisma: PrismaClient,
  transferId: string,
  mutate: (current: PhoneCallTransferRow) => PhoneCallTransferRow | null,
): Promise<PhoneCallTransferRow | null> =>
  prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM phone_calls WHERE transfer_id = ${transferId}::uuid FOR UPDATE`
    const callRow = await tx.phoneCall.findUnique({ where: { transferId }, select: { id: true, transfer: true } })
    const current = parsePhoneCallTransfer(callRow?.transfer)
    if (!callRow || !current) return null
    const next = mutate(current)
    if (!next) return null
    const stamped: PhoneCallTransferRow = { ...next, updatedAt: new Date() }
    await tx.phoneCall.update({ where: { id: callRow.id }, data: phoneTransferColumns(stamped) })
    return stamped
  })

export const TransferReservation = z.object({ product: z.literal('nessie'), grant_id: z.string(),
  delegate_id: z.string(), from: z.string(), to: z.string(),
  max_duration_seconds: z.number().int().min(1).max(PHONE_CALL_MAX_SECONDS),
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
  actor: AuthorizedActionContext; call: PhoneCall; to: string; idempotencyKey: string }) => {
  const { prisma, sms, actor, call, to, idempotencyKey } = input
  const subject = actor.actionContext.uoaIdentity?.subject
  if (!subject) throw new SmsDomainError('VOICE_TRANSFER_IDENTITY_REQUIRED', 403)
  const allocation = await prisma.smsAllocation.findUniqueOrThrow({ where: { id: call.allocationId } })
  if (allocation.personalOwnerSub && allocation.personalOwnerSub !== subject) {
    throw new SmsDomainError('VOICE_PERSONAL_OWNER_REQUIRED', 403)
  }
  const priorCall = await prisma.phoneCall.findUnique({ where: { id: call.id }, select: { transfer: true } })
  const prior = parsePhoneCallTransfer(priorCall?.transfer)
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
    const locked = await tx.phoneCall.findUniqueOrThrow({ where: { id: call.id }, select: { transfer: true } })
    const existing = parsePhoneCallTransfer(locked.transfer)
    if (existing) {
      if (existing.id !== idempotencyKey || existing.toNumber !== to || existing.requestedBySubject !== subject) {
        throw new SmsDomainError('VOICE_TRANSFER_KEY_REUSED', 409)
      }
      return existing
    }
    const now = new Date()
    const created: PhoneCallTransferRow = {
      id: idempotencyKey,
      callId: call.id,
      requestedBySubject: subject,
      fromNumber: live.allocation.number.number,
      toNumber: to,
      deadline,
      maxDurationSeconds: remaining,
      fingerprint,
      state: 'preparing',
      grantId: null,
      reservationId: null,
      reservationRequest: null,
      providerCallSid: null,
      providerStatus: null,
      lastProviderSequence: -1,
      billingState: 'unreserved',
      durationSeconds: null,
      consumedCredits: null,
      grantRevokedAt: null,
      createdAt: now,
      updatedAt: now,
    }
    await tx.phoneCall.update({ where: { id: call.id }, data: phoneTransferColumns(created) })
    return created
  })
  if (transfer.state !== 'preparing') return transfer
  const acquired = await prisma.smsOperation.findFirst({ where: { numberId: live.allocation.numberId,
    kind: 'acquire', state: 'succeeded' } })
  if (!acquired) throw new SmsDomainError('VOICE_BILLING_UNAVAILABLE', 503)
  const human = await createUoaBillingClient(prisma, actor)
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
  transfer = (await updatePhoneTransfer(prisma, transfer.id, (cur) => ({ ...cur, grantId: grant.id })))!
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
      const locked = await tx.phoneCall.findUniqueOrThrow({ where: { id: call.id }, select: { transfer: true } })
      const current = parsePhoneCallTransfer(locked.transfer)!
      if (current.reservationRequest) return TransferReservation.parse(current.reservationRequest)
      const next: PhoneCallTransferRow = {
        ...current,
        reservationRequest: proposed as unknown as Prisma.JsonValue,
        updatedAt: new Date(),
      }
      await tx.phoneCall.update({ where: { id: call.id }, data: phoneTransferColumns(next) })
      return proposed
    })
  }
  const reservation = await billing.reserve(reservationRequest)
  if (reservation.state !== 'reserved' || reservation.call_sid !== null
    || reservation.max_duration_seconds !== transfer.maxDurationSeconds) throw new Error('Telephone transfer hold unavailable')
  await updatePhoneTransfer(prisma, transfer.id, (cur) => ({
    ...cur,
    reservationId: reservation.reservation_id,
    billingState: 'reserved',
  }))
  await checkPhoneTransferBinding(prisma, sms, await prisma.phoneCall.findUniqueOrThrow({ where: { id: call.id } }), to)
  if (phoneTransferRemaining(transfer.deadline) < 10) throw new SmsDomainError('VOICE_TRANSFER_TIME_EXPIRED', 409)
  const claimed = await updatePhoneTransfer(prisma, transfer.id, (cur) =>
    cur.state === 'preparing' ? { ...cur, state: 'claiming' } : null)
  if (!claimed) {
    const latest = await prisma.phoneCall.findUniqueOrThrow({ where: { transferId: transfer.id }, select: { transfer: true } })
    return parsePhoneCallTransfer(latest.transfer)!
  }
  try {
    const claim = await billing.claim({ product: 'nessie', dispatch_id: transfer.id,
      request_fingerprint: transfer.fingerprint })
    if (claim.state !== 'dispatching' || !claim.dispatch_token) throw new Error('Telephone transfer claim unavailable')
    await updatePhoneTransfer(prisma, transfer.id, (cur) => ({ ...cur, state: 'redirecting' }))
    const redirected = await twilioControlVoiceCall(sms.provider, { sid: call.providerCallSid!, action: 'transfer',
      publicOrigin: new URL(sms.publicInboundUrl).origin, maxDurationSeconds: paid.maxDurationSeconds,
      transferUrl: phoneTransferCallbackUrl(sms.publicInboundUrl, 'transfer-connect', transfer.id) })
    if (redirected.from !== call.fromNumber || redirected.to !== call.toNumber) throw new Error('Telephone transfer leg changed')
  } catch {
    await updatePhoneTransfer(prisma, transfer.id, (cur) =>
      cur.state === 'claiming' || cur.state === 'redirecting' ? { ...cur, state: 'uncertain' } : null)
  }
  const latest = await prisma.phoneCall.findUniqueOrThrow({ where: { transferId: transfer.id }, select: { transfer: true } })
  return parsePhoneCallTransfer(latest.transfer)!
}

export const publicPhoneTransfer = (transfer: PhoneCallTransferRow) => ({ id: transfer.id,
  to: transfer.toNumber, state: transfer.state, status: transfer.providerStatus,
  billingState: transfer.billingState, deadline: transfer.deadline, createdAt: transfer.createdAt })
