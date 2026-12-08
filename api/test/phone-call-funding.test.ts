import assert from 'node:assert/strict'
import test from 'node:test'
import type { PhoneCall, PrismaClient, SmsOperation } from '@prisma/client'
import { UoaBillingError } from '../src/services/uoa-billing-errors.js'
import { PhoneBillingOperation, phoneCallFingerprint, phoneCallFundingRungs, reservePhoneCallTime }
  from '../src/services/voice/telephony/phone-call-funding.js'
import { PHONE_CALL_MAX_SECONDS } from '../src/services/voice/telephony/phone-voice-grants.js'

const call = { id: '7f0c7d84-4d61-4a37-9d7c-4a4c9c9d5a10', allocationId: 'allocation', agentId: 'agent',
  direction: 'inbound', fromNumber: '+447700900123', toNumber: '+447700900456',
  providerCallSid: `CA${'a'.repeat(32)}` } as PhoneCall
const model = { provider: 'openai' as const, model: 'gpt-realtime-2.1', voice: 'marin' }
const grantId = 'grant-1'

/** One stored billing operation behind the call's row lock, as Postgres would hold it. */
const ledger = (rungs: number[]) => {
  let stored: PhoneBillingOperation = { callId: call.id, grantId,
    fingerprint: phoneCallFingerprint(call, grantId, model, rungs[0]!), maxDurationSeconds: rungs[0]!,
    reservationId: null, reservationRequest: null, streamStartedAt: null, streamStoppedAt: null, streamSid: null }
  const tx = {
    $queryRaw: async () => [],
    smsOperation: {
      findUniqueOrThrow: async () => ({ id: 'operation', input: stored }),
      update: async ({ data }: { data: { input: PhoneBillingOperation } }) => { stored = data.input },
    },
  }
  return {
    prisma: { $transaction: async (work: (client: typeof tx) => Promise<unknown>) => work(tx) } as
      unknown as PrismaClient,
    operation: () => ({ id: 'operation', input: stored }) as unknown as SmsOperation,
  }
}

/** UOA holding `affordable` seconds of prepaid credit; `policy` is the longest call it quotes. */
const uoa = (affordable: number, policy = PHONE_CALL_MAX_SECONDS) => {
  const quoted: number[] = [], reserved: number[] = []
  return {
    quoted, reserved,
    billing: {
      quote: async (body: { max_duration_seconds: number }) => {
        quoted.push(body.max_duration_seconds)
        if (body.max_duration_seconds > policy) {
          throw new UoaBillingError('UOA_BILLING_UPSTREAM_REJECTED', 'Voice evidence unavailable.', 503)
        }
        return { id: `quote-${body.max_duration_seconds}`, direction: 'inbound',
          stream_tariff: { disclosure_version: 'fixture' } }
      },
      reserve: async (body: { max_duration_seconds: number; request_fingerprint: string }) => {
        reserved.push(body.max_duration_seconds)
        if (body.max_duration_seconds > affordable) {
          throw new UoaBillingError('BILLING_VOICE_INSUFFICIENT_CREDITS', 'Not enough prepaid credits.', 402)
        }
        return { reservation_id: 'reservation', state: 'reserved', max_duration_seconds: body.max_duration_seconds }
      },
    } as never,
  }
}

const reserve = (affordable: number, policy?: number) => {
  const rungs = phoneCallFundingRungs(PHONE_CALL_MAX_SECONDS)
  const store = ledger(rungs)
  const fake = uoa(affordable, policy)
  return { fake, result: reservePhoneCallTime({ prisma: store.prisma, billing: fake.billing, call,
    operation: store.operation(), grantId, model, rungs }) }
}

test('a call is funded for the longest time its grant allows while the credits cover it', async () => {
  const { fake, result } = reserve(PHONE_CALL_MAX_SECONDS)
  const { saved } = await result
  assert.deepEqual(fake.reserved, [14_400])
  assert.equal(saved.maxDurationSeconds, 14_400)
  assert.notEqual(saved.creditLimited, true)
  assert.equal(saved.reservationRequest?.request_fingerprint, phoneCallFingerprint(call, grantId, model, 14_400))
})

test('credits that cannot cover a long call fund a shorter one and mark its end as credits running out', async () => {
  const { fake, result } = reserve(1_000)
  const { saved } = await result
  assert.deepEqual(fake.reserved, [14_400, 3_600, 900])
  assert.equal(saved.maxDurationSeconds, 900)
  assert.equal(saved.creditLimited, true)
  assert.equal(saved.fingerprint, phoneCallFingerprint(call, grantId, model, 900))
  assert.equal(saved.reservationRequest?.max_duration_seconds, 900)
})

test('a call the credits cannot fund for its shortest length is refused exactly as before', async () => {
  const { fake, result } = reserve(100)
  await assert.rejects(result, (error: unknown) =>
    error instanceof UoaBillingError && error.code === 'BILLING_VOICE_INSUFFICIENT_CREDITS')
  assert.deepEqual(fake.reserved, [14_400, 3_600, 900, 240])
})

test('a UOA deployment that quotes shorter calls is followed without blaming credits', async () => {
  const { fake, result } = reserve(PHONE_CALL_MAX_SECONDS, 900)
  const { saved } = await result
  assert.deepEqual(fake.quoted, [14_400, 3_600, 900])
  assert.deepEqual(fake.reserved, [900])
  assert.notEqual(saved.creditLimited, true)
})

test('a grant made before long calls keeps its four-minute call', () => {
  assert.deepEqual(phoneCallFundingRungs(240), [240])
  assert.deepEqual(phoneCallFundingRungs(PHONE_CALL_MAX_SECONDS), [14_400, 3_600, 900, 240])
})
