import { createHash } from 'node:crypto'
import type { PhoneCall, PrismaClient } from '@prisma/client'
import type { LedgerIdentityService, LedgerAttribution } from '@nessie/runtime'
import { safeFetch } from '@nessie/runtime'
import { z } from 'zod'
import { StoredVoiceGrant } from './phone-voice-grants.js'
import { uoaVoiceBilling } from './uoa-voice-billing.js'
import { parseVoiceDiscovery, VoiceSessionProviderSchema } from './ledger-telephone-models.js'
import type { TelephoneModelChoice } from './telephone-model-choice.js'

export type TelephoneModel = TelephoneModelChoice
const ReservationRequest = z.object({ product: z.literal('nessie'), grant_id: z.string(),
  delegate_id: z.string(), from: z.string(), to: z.string(), max_duration_seconds: z.number().int(),
  media_stream: z.literal(true), quote_id: z.string(), dispatch_id: z.string(), request_fingerprint: z.string(),
  conversation_id: z.string(), leg_id: z.string(), call_sid: z.string().nullable(),
  parent_reservation_id: z.null(), stream_disclosure_version: z.string() })
export const PhoneBillingOperation = z.object({ callId: z.string().uuid(), grantId: z.string(),
  fingerprint: z.string(), maxDurationSeconds: z.number().int().min(30).max(240),
  reservationId: z.string().nullable(), reservationRequest: ReservationRequest.nullable(),
  streamStartedAt: z.string().datetime().nullable(),
  streamStoppedAt: z.string().datetime().nullable(), streamSid: z.string().nullable() })

export const telephoneLedgerHeaders = async (input: {
  identity: LedgerIdentityService; attribution: LedgerAttribution; env?: NodeJS.ProcessEnv
}) => {
  const env = input.env ?? process.env
  const base = new URL(env.LEDGER_PUBLIC_URL ?? '')
  const token = env.LEDGER_PROXY_TOKEN?.trim()
  if (base.protocol !== 'https:' || base.username || base.password || !token) {
    throw new Error('Telephone Ledger unavailable')
  }
  const signed = await input.identity.requestHeaders(input.attribution, { requireUoaIdentity: true })
  const headers: Record<string, string> = { Authorization: `Bearer ${token}` }
  for (const [key, value] of Object.entries(signed)) {
    if (!['x-nessie-context', 'x-uoa-delegation'].includes(key.toLowerCase()) || !value.trim()) {
      throw new Error('Invalid telephone Ledger identity')
    }
    headers[key] = value
  }
  if (!['x-uoa-delegation', 'x-nessie-context'].every(required =>
    Object.keys(headers).some(key => key.toLowerCase() === required))) {
    throw new Error('Missing telephone billing delegation')
  }
  return { origin: base.origin, headers }
}

export const phoneBillingGrant = async (prisma: PrismaClient, call: PhoneCall) => {
  const allocation = await prisma.smsAllocation.findFirst({ where: { id: call.allocationId,
    endedAt: null, number: { voiceAllowed: true, voiceCapable: true, status: { in: ['setup', 'active'] } },
    endpoint: { organizationId: call.organizationId, teamId: call.teamId } },
  include: { number: true, voiceBinding: true } })
  if (!allocation || !call.agentId || call.endedAt
    || (allocation.voiceBinding && (allocation.voiceBinding.agentId !== call.agentId
      || allocation.voiceBinding.revision !== call.bindingRevision
      || (call.direction === 'inbound' && !allocation.voiceBinding.inboundEnabled)
      || (call.direction === 'outbound' && !allocation.voiceBinding.outboundEnabled)))) {
    throw new Error('Telephone allocation unavailable')
  }
  const operations = await prisma.smsOperation.findMany({ where: { numberId: allocation.numberId,
    kind: 'voice_grant', state: 'active', AND: [
      { input: { path: ['direction'], equals: call.direction } },
      ...(call.direction === 'outbound' ? [{ input: { path: ['destinations'], array_contains: [call.toNumber] } }] : []),
    ] }, orderBy: { createdAt: 'desc' }, take: 20 })
  const stored = operations.map(item => StoredVoiceGrant.parse(item.input)).find(item =>
    item.allocationId === call.allocationId && item.agentId === call.agentId
    && item.bindingRevision === (allocation.voiceBinding?.revision ?? null)
    && item.ownerSubject === allocation.personalOwnerSub && item.direction === call.direction
    && (call.direction === 'inbound' || item.destinations.includes(call.toNumber)) && item.grantId)
  if (!stored?.grantId) throw new Error('Telephone grant unavailable')
  const grant = await uoaVoiceBilling().grantRead({ product: 'nessie', grant_id: stored.grantId })
  if (grant.state !== 'active' || !grant.billing_origin || grant.delegate_id !== call.agentId
    || grant.number_id !== stored.resourceId || grant.allocation_id !== call.allocationId
    || grant.direction !== call.direction || grant.purpose !== 'agent_call'
    || grant.billing_origin.organisation_id !== call.organizationId
    || grant.billing_origin.team_id !== call.teamId) {
    throw new Error('Telephone grant scope changed')
  }
  return { grant, allocation }
}

export const phoneLedgerAttribution = (call: PhoneCall,
  origin: NonNullable<Awaited<ReturnType<typeof phoneBillingGrant>>['grant']['billing_origin']>): LedgerAttribution => ({
  organizationId: call.organizationId, teamId: call.teamId, actorType: 'agent',
  actorId: call.agentId!, agentId: call.agentId, systemComponent: 'telephone',
  sessionId: call.id, correlationId: call.id,
  uoaIdentity: { subject: origin.subject, organizationId: origin.organisation_id,
    teamId: origin.team_id, tokenVersion: origin.token_version },
})

/** Freeze quote, tariff and reservation before a stream is issued. Replays use
 * the same dispatch key and fingerprint; uncertain reservations are not released.
 */
export const admitPaidPhoneCall = async (input: {
  prisma: PrismaClient; call: PhoneCall; identity: LedgerIdentityService
  resolveModel: (agentId: string) => Promise<TelephoneModel | null>
}): Promise<PhoneCall> => {
  const { prisma, call } = input
  const { grant, allocation } = await phoneBillingGrant(prisma, call)
  const pinned = VoiceSessionProviderSchema.safeParse(call.modelProvider)
  const model = pinned.success && call.modelId && call.voiceId
    ? { provider: pinned.data, model: call.modelId, voice: call.voiceId }
    : await input.resolveModel(call.agentId!)
  if (!model) throw new Error('Telephone model unavailable')
  const auth = await telephoneLedgerHeaders({ identity: input.identity,
    attribution: phoneLedgerAttribution(call, grant.billing_origin!) })
  const response = await safeFetch(new URL('/v1/voice/models', auth.origin), {
    headers: auth.headers, signal: AbortSignal.timeout(15_000),
  }, { maxRedirects: 0 })
  if (!response.ok) throw new Error('Telephone model discovery unavailable')
  const catalog = parseVoiceDiscovery(await response.json())
  if (!catalog.models.some(item => item.provider === model.provider && item.model === model.model
    && item.voices.some(voice => voice.voice === model.voice)
    && (item.provider === 'openai' || item.formats.includes('audio/pcmu')))) {
    throw new Error('Telephone model not entitled')
  }
  const maxDurationSeconds = Math.min(grant.max_duration_seconds, 240)
  const fingerprint = createHash('sha256').update(JSON.stringify({ callId: call.id, grantId: grant.id,
    allocationId: call.allocationId, from: call.fromNumber, to: call.toNumber,
    model, maxDurationSeconds })).digest('hex')
  const frozen = { callId: call.id, grantId: grant.id, fingerprint, maxDurationSeconds,
    reservationId: null, reservationRequest: null, streamStartedAt: null, streamStoppedAt: null, streamSid: null }
  const operation = await prisma.smsOperation.upsert({ where: { organizationId_key: {
    organizationId: call.organizationId, key: call.id,
  } }, create: { organizationId: call.organizationId, numberId: allocation.numberId,
    kind: 'voice_call', key: call.id, state: 'pending', input: frozen }, update: {} })
  const saved = PhoneBillingOperation.parse(operation.input)
  if (operation.kind !== 'voice_call' || saved.fingerprint !== fingerprint) throw new Error('Telephone intent changed')
  if (call.billingState === 'reserved' && saved.reservationId === call.billingReservationId) {
    if (call.direction === 'inbound') {
      const claim = await uoaVoiceBilling().claim({ product: 'nessie', dispatch_id: call.id,
        request_fingerprint: fingerprint })
      if (claim.state !== 'dispatching') throw new Error('Telephone inbound dispatch refused')
    }
    return call
  }
  const billing = uoaVoiceBilling()
  const quoteInput = { product: 'nessie', grant_id: grant.id, delegate_id: call.agentId!,
    from: call.fromNumber, to: call.toNumber, max_duration_seconds: maxDurationSeconds, media_stream: true }
  let request = saved.reservationRequest
  if (!request) {
    const quote = await billing.quote(quoteInput)
    if (!quote.stream_tariff || quote.direction !== call.direction) throw new Error('Telephone tariff unavailable')
    const proposed = ReservationRequest.parse({ ...quoteInput, quote_id: quote.id, dispatch_id: call.id,
      request_fingerprint: fingerprint, conversation_id: call.id, leg_id: call.id,
      call_sid: call.providerCallSid, parent_reservation_id: null,
      stream_disclosure_version: quote.stream_tariff.disclosure_version })
    // A database lock chooses one exact quote request before external reservation.
    request = await prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM phone_calls WHERE id = ${call.id}::uuid FOR UPDATE`
      const current = await tx.smsOperation.findUniqueOrThrow({ where: { id: operation.id } })
      const frozen = PhoneBillingOperation.parse(current.input)
      if (frozen.reservationRequest) return frozen.reservationRequest
      await tx.smsOperation.update({ where: { id: operation.id }, data: {
        input: { ...frozen, reservationRequest: proposed },
      } })
      return proposed
    })
  }
  const reservation = await billing.reserve(request)
  if (!['reserved', 'dispatching'].includes(reservation.state)) throw new Error('Telephone hold unavailable')
  await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM phone_calls WHERE id = ${call.id}::uuid FOR UPDATE`
    const current = await tx.smsOperation.findUniqueOrThrow({ where: { id: operation.id } })
    const persisted = PhoneBillingOperation.parse(current.input)
    await tx.smsOperation.update({ where: { id: operation.id }, data: { state: 'active',
      input: { ...persisted, reservationRequest: request, reservationId: reservation.reservation_id } } })
    await tx.phoneCall.updateMany({ where: { id: call.id, endedAt: null, billingState: 'unreserved' }, data: {
      billingState: 'reserved', billingReservationId: reservation.reservation_id,
      modelProvider: model.provider, modelId: model.model, voiceId: model.voice,
    } })
  })
  if (call.direction === 'inbound') {
    const claim = await billing.claim({ product: 'nessie', dispatch_id: call.id, request_fingerprint: fingerprint })
    if (claim.state !== 'dispatching') throw new Error('Telephone inbound dispatch refused')
  }
  return prisma.phoneCall.findUniqueOrThrow({ where: { id: call.id } })
}
