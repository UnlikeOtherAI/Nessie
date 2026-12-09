import { Prisma, type PrismaClient } from '@prisma/client'
import { PhoneBillingOperation } from './phone-call-funding.js'
import { uoaVoiceBilling } from './uoa-voice-billing.js'

/** Durable evidence precedes transport. Any lost response is replayed under
 * the same dispatch fingerprint. No provider disconnect invents a stop time.
 */
export const reconcilePhoneBilling = async (prisma: PrismaClient, callId: string) => {
  const call = await prisma.phoneCall.findUnique({ where: { id: callId } })
  if (!call?.providerCallSid) return
  const operation = await prisma.smsOperation.findUnique({ where: { organizationId_key: {
    organizationId: call.organizationId, key: call.id,
  } } })
  if (!operation || operation.kind !== 'voice_call') return
  const saved = PhoneBillingOperation.parse(operation.input)
  if (!saved.reservationId) return
  const billing = uoaVoiceBilling()
  const receipt = { product: 'nessie', dispatch_id: call.id, request_fingerprint: saved.fingerprint,
    call_sid: call.providerCallSid }
  if (saved.streamSid && saved.streamStartedAt) {
    await billing.stream({ ...receipt, stream_sid: saved.streamSid, event: 'start',
      started_at: saved.streamStartedAt, stopped_at: null })
    if (saved.streamStoppedAt) await billing.stream({ ...receipt, stream_sid: saved.streamSid, event: 'stop',
      started_at: saved.streamStartedAt, stopped_at: saved.streamStoppedAt })
  }
  await billing.receipt(receipt)
  const state = await billing.read({ product: 'nessie', dispatch_id: call.id })
  if (state.reservation_id !== saved.reservationId || state.call_sid !== call.providerCallSid) {
    throw new Error('Telephone settlement scope changed')
  }
  if (state.state === 'settled') {
    if (state.consumed_credits === null) throw new Error('Telephone settled without a charge')
    const consumed = new Prisma.Decimal(state.consumed_credits)
    await prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM phone_calls WHERE id = ${call.id}::uuid FOR UPDATE`
      const current = await tx.phoneCall.findUniqueOrThrow({ where: { id: call.id } })
      if (current.consumedCredits && !current.consumedCredits.equals(consumed)) {
        throw new Error('Telephone settled charge changed')
      }
      await tx.smsOperation.update({ where: { id: operation.id }, data: { state: 'succeeded' } })
      await tx.phoneCall.update({ where: { id: call.id }, data: {
        billingState: 'settled', consumedCredits: consumed,
      } })
    })
  }
}

export const recordPhoneStreamEvidence = async (prisma: PrismaClient,
  callId: string, event: 'start' | 'stop', submit = true) => {
  await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM phone_calls WHERE id = ${callId}::uuid FOR UPDATE`
    const call = await tx.phoneCall.findUniqueOrThrow({ where: { id: callId } })
    const operation = await tx.smsOperation.findUniqueOrThrow({ where: { organizationId_key: {
      organizationId: call.organizationId, key: callId,
    } } })
    if (operation.kind !== 'voice_call' || !call.streamSid || !call.streamClaimedAt) throw new Error('Telephone stream unbound')
    const saved = PhoneBillingOperation.parse(operation.input)
    if (event === 'start') await tx.phoneCall.updateMany({ where: { id: callId, endedAt: null },
      data: { status: 'in-progress', answeredAt: call.answeredAt ?? new Date() } })
    if (saved.streamSid && saved.streamSid !== call.streamSid) throw new Error('Telephone stream changed')
    if (event === 'stop' && !saved.streamStartedAt) throw new Error('Telephone stream start missing')
    await tx.smsOperation.update({ where: { id: operation.id }, data: { input: { ...saved,
      streamSid: call.streamSid,
      streamStartedAt: saved.streamStartedAt ?? call.streamClaimedAt.toISOString(),
      streamStoppedAt: event === 'stop' ? saved.streamStoppedAt ?? new Date().toISOString() : saved.streamStoppedAt,
    } } })
  })
  if (submit) await reconcilePhoneBilling(prisma, callId)
}

/** Keeps why Nessie ended the call with its billing record, for the call history. */
export const recordPhoneCallEnding = async (prisma: PrismaClient, callId: string,
  endedFor: NonNullable<PhoneBillingOperation['endedFor']>) => {
  await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM phone_calls WHERE id = ${callId}::uuid FOR UPDATE`
    const call = await tx.phoneCall.findUniqueOrThrow({ where: { id: callId } })
    const operation = await tx.smsOperation.findUniqueOrThrow({ where: { organizationId_key: {
      organizationId: call.organizationId, key: callId,
    } } })
    if (operation.kind !== 'voice_call') throw new Error('Telephone billing record missing')
    const saved = PhoneBillingOperation.parse(operation.input)
    if (saved.endedFor) return
    await tx.smsOperation.update({ where: { id: operation.id }, data: { input: { ...saved, endedFor } } })
  })
}
