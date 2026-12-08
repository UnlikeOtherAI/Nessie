import { createHash } from 'node:crypto'
import type { PhoneCall, PrismaClient, SmsOperation } from '@prisma/client'
import { z } from 'zod'
import { UoaBillingError } from '../../uoa-billing-errors.js'
import { PHONE_CALL_MAX_SECONDS } from './phone-voice-grants.js'
import type { uoaVoiceBilling } from './uoa-voice-billing.js'

export type TelephoneModel = { provider: 'openai'; model: string; voice: string }

const ReservationRequest = z.object({ product: z.literal('nessie'), grant_id: z.string(),
  delegate_id: z.string(), from: z.string(), to: z.string(), max_duration_seconds: z.number().int(),
  media_stream: z.literal(true), quote_id: z.string(), dispatch_id: z.string(), request_fingerprint: z.string(),
  conversation_id: z.string(), leg_id: z.string(), call_sid: z.string().nullable(),
  parent_reservation_id: z.null(), stream_disclosure_version: z.string() })
export const PhoneBillingOperation = z.object({ callId: z.string().uuid(), grantId: z.string(),
  fingerprint: z.string(), maxDurationSeconds: z.number().int().min(1).max(PHONE_CALL_MAX_SECONDS),
  reservationId: z.string().nullable(), reservationRequest: ReservationRequest.nullable(),
  // True once UOA refused a longer reservation for want of credits, so the call's
  // funded end is the organisation running out of credits.
  creditLimited: z.boolean().optional(),
  // Why Nessie ended the call at its funded end; absent when somebody hung up.
  endedFor: z.enum(['credits_exhausted', 'time_limit']).optional(),
  streamStartedAt: z.string().datetime().nullable(),
  streamStoppedAt: z.string().datetime().nullable(), streamSid: z.string().nullable() })
export type PhoneBillingOperation = z.infer<typeof PhoneBillingOperation>

/** UOA reserves one fixed duration per call and cannot extend it, so a call
 * asks for the longest time its grant allows and steps down only when the
 * organisation's credits cannot cover it. 240 seconds stays the shortest call,
 * so whether a call is admitted at all is decided exactly as before.
 */
const SHORTEST_CALL_SECONDS = 240
export const phoneCallFundingRungs = (grantSeconds: number): number[] => {
  const top = Math.min(grantSeconds, PHONE_CALL_MAX_SECONDS)
  return [...new Set([top, 3_600, 900, SHORTEST_CALL_SECONDS].filter(seconds => seconds <= top))]
    .sort((a, b) => b - a)
}

export const phoneCallFingerprint = (call: PhoneCall, grantId: string, model: TelephoneModel,
  maxDurationSeconds: number) => createHash('sha256').update(JSON.stringify({ callId: call.id, grantId,
  allocationId: call.allocationId, from: call.fromNumber, to: call.toNumber, model, maxDurationSeconds }))
  .digest('hex')

type Billing = Pick<ReturnType<typeof uoaVoiceBilling>, 'quote' | 'reserve'>

const lockedOperation = async (prisma: PrismaClient, call: PhoneCall, operationId: string,
  change: (saved: PhoneBillingOperation) => PhoneBillingOperation | null): Promise<PhoneBillingOperation> =>
  prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM phone_calls WHERE id = ${call.id}::uuid FOR UPDATE`
    const current = await tx.smsOperation.findUniqueOrThrow({ where: { id: operationId } })
    const saved = PhoneBillingOperation.parse(current.input)
    const next = change(saved)
    if (!next) return saved
    await tx.smsOperation.update({ where: { id: operationId }, data: { input: next } })
    return next
  })

/** Reserves the longest funded time on the rungs, replaying a stored request first.
 * A refused rung is advanced under the call's row lock, so concurrent webhook
 * retries agree on one request per rung and UOA's dispatch key stays exact.
 */
export const reservePhoneCallTime = async (input: {
  prisma: PrismaClient; billing: Billing; call: PhoneCall; operation: SmsOperation
  grantId: string; model: TelephoneModel; rungs: number[]
}) => {
  const { prisma, billing, call, operation, grantId, model, rungs } = input
  const floor = rungs[rungs.length - 1]!
  let saved = PhoneBillingOperation.parse(operation.input)
  const stepDown = async (from: PhoneBillingOperation, creditLimited: boolean) => {
    const next = rungs.find(seconds => seconds < from.maxDurationSeconds)
    if (next === undefined) return null
    return lockedOperation(prisma, call, operation.id, current => current.fingerprint !== from.fingerprint ? null : {
      ...current, maxDurationSeconds: next, reservationRequest: null,
      fingerprint: phoneCallFingerprint(call, grantId, model, next),
      creditLimited: current.creditLimited === true || creditLimited,
    })
  }
  for (;;) {
    let request = saved.reservationRequest
    if (!request) {
      const quoteInput = { product: 'nessie', grant_id: grantId, delegate_id: call.agentId!,
        from: call.fromNumber, to: call.toNumber, max_duration_seconds: saved.maxDurationSeconds,
        media_stream: true }
      let quote: Awaited<ReturnType<Billing['quote']>>
      try {
        quote = await billing.quote(quoteInput)
      } catch (error) {
        // UOA's deployment policy may fund shorter calls than its protocol allows;
        // it says so with a 503, and a shorter call is still a call.
        const lower = error instanceof UoaBillingError && error.statusCode === 503
          && saved.maxDurationSeconds > floor ? await stepDown(saved, false) : null
        if (!lower) throw error
        saved = lower
        continue
      }
      if (!quote.stream_tariff || quote.direction !== call.direction) throw new Error('Telephone tariff unavailable')
      const proposed = ReservationRequest.parse({ ...quoteInput, quote_id: quote.id, dispatch_id: call.id,
        request_fingerprint: saved.fingerprint, conversation_id: call.id, leg_id: call.id,
        call_sid: call.providerCallSid, parent_reservation_id: null,
        stream_disclosure_version: quote.stream_tariff.disclosure_version })
      const fingerprint = saved.fingerprint
      saved = await lockedOperation(prisma, call, operation.id, current =>
        current.reservationRequest || current.fingerprint !== fingerprint ? null
          : { ...current, reservationRequest: proposed })
      request = saved.reservationRequest
      if (!request) continue
    }
    try {
      return { reservation: await billing.reserve(request), saved }
    } catch (error) {
      const lower = error instanceof UoaBillingError && error.code === 'BILLING_VOICE_INSUFFICIENT_CREDITS'
        ? await stepDown(saved, true) : null
      if (!lower) throw error
      saved = lower
    }
  }
}
