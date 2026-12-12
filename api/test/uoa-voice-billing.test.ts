import assert from 'node:assert/strict'
import test from 'node:test'
import { BILLING_VOICE_PATHS } from '@unlikeotherai/billing-statement-protocol'
import { uoaVoiceBilling } from '../src/services/voice/telephony/uoa-voice-billing.js'
import { uoaBillingRefusal } from '../src/services/uoa-billing-errors.js'
import { env } from './uoa-billing-statement-fixtures.js'

const settings = { ...env, NESSIE_UOA_VOICE_RUNTIME_APP_KEY: `uoa_app_${'v'.repeat(32)}` }
const quoteRequest = { product: 'nessie', grant_id: 'grant-1', delegate_id: 'agent-1',
  from: '+447700900111', to: '+447700900222', max_duration_seconds: 600 }
const dispatchId = '00000000-0000-4000-8000-000000000001'
const reservationRequest = { ...quoteRequest, dispatch_id: dispatchId,
  request_fingerprint: 'a'.repeat(64), quote_id: 'quote-1',
  conversation_id: 'conversation-1', leg_id: 'leg-1', call_sid: null,
  parent_reservation_id: null }
const reservation = { reservation_id: 'reservation-1', dispatch_id: dispatchId,
  state: 'reserved', dispatch_token: null, reserved_credits: '0.50',
  consumed_credits: null, call_sid: null, max_duration_seconds: 600,
  claim_expires_at: new Date(Date.now() + 60_000).toISOString() }
const streamTariff = { currency: 'USD', price_per_minute: '0.0044',
  customer_price_per_minute: '0.005588', rounding_seconds: 60, max_streams: 1,
  disclosure_version: 'stream-rate-1', basis: 'nessie_duration_rounded_minute' }
const grant = { id: 'grant-1', number_id: 'number-1', allocation_id: 'allocation-1',
  delegate_id: 'agent-1', direction: 'outbound', purpose: 'agent_call',
  max_duration_seconds: 600, max_concurrent_calls: 1, destinations: ['+447700900222'],
  state: 'active', billing_origin: { subject: 'user-1', token_version: 3,
    organisation_id: 'org-1', team_id: 'team-1',
    expires_at: new Date(Date.now() + 30_000).toISOString() } }

test('Voice grant read pins current billing origin without treating it as caller identity', async () => {
  const read = (value: object) => uoaVoiceBilling({ env: settings,
    fetchImpl: async () => Response.json(value) }).grantRead({ product: 'nessie', grant_id: grant.id })
  assert.deepEqual((await read(grant)).billing_origin, grant.billing_origin)
  await assert.rejects(read({ ...grant, billing_origin: null }),
    { code: 'UOA_BILLING_RESPONSE_INVALID' })
  await assert.rejects(read({ ...grant, billing_origin: { ...grant.billing_origin,
    expires_at: new Date(Date.now() - 1000).toISOString() } }),
  { code: 'UOA_BILLING_RESPONSE_INVALID' })
  await assert.rejects(read({ ...grant, state: 'revoked' }),
    { code: 'UOA_BILLING_RESPONSE_INVALID' })
})

test('voice runtime uses only the machine key and pins quote and reservation identity', async () => {
  const calls: string[] = []
  const service = uoaVoiceBilling({ env: settings, fetchImpl: async (url, init) => {
    calls.push(url.pathname)
    assert.equal(url.origin, 'https://1.1.1.1')
    const headers = new Headers(init.headers)
    assert.equal(headers.get('X-UOA-App-Key'), settings.NESSIE_UOA_VOICE_RUNTIME_APP_KEY)
    assert.equal(headers.get('X-UOA-Actor'), null)
    const body = JSON.parse(String(init.body)) as Record<string, unknown>
    if (url.pathname === BILLING_VOICE_PATHS.quote) {
      assert.deepEqual(body, quoteRequest)
      return Response.json({ id: 'quote-1', grant_id: quoteRequest.grant_id,
        from: quoteRequest.from, to: quoteRequest.to, direction: 'outbound',
        max_duration_seconds: 600, reserved_credits: '0.50',
        stream_tariff: null,
        expires_at: new Date(Date.now() + 60_000).toISOString() })
    }
    assert.equal(url.pathname, BILLING_VOICE_PATHS.reserve)
    assert.deepEqual(body, reservationRequest)
    return Response.json(reservation)
  } })
  assert.equal((await service.quote(quoteRequest)).id, 'quote-1')
  assert.equal((await service.reserve(reservationRequest)).reservation_id, 'reservation-1')
  assert.deepEqual(calls, [BILLING_VOICE_PATHS.quote, BILLING_VOICE_PATHS.reserve])
})

test('Voice stream quote requires a disclosed tariff and stream events pin the call', async () => {
  const streamQuote = { ...quoteRequest, media_stream: true }
  const streamRequest = { product: 'nessie', dispatch_id: dispatchId,
    request_fingerprint: 'a'.repeat(64), call_sid: `CA${'1'.repeat(32)}`,
    stream_sid: `MZ${'2'.repeat(32)}`, event: 'start' as const,
    started_at: new Date().toISOString(), stopped_at: null }
  const paths: string[] = []
  const service = uoaVoiceBilling({ env: settings, fetchImpl: async (url, init) => {
    paths.push(url.pathname)
    const body = JSON.parse(String(init.body)) as Record<string, unknown>
    if (url.pathname === BILLING_VOICE_PATHS.quote) {
      assert.deepEqual(body, streamQuote)
      return Response.json({ id: 'quote-1', grant_id: quoteRequest.grant_id,
        from: quoteRequest.from, to: quoteRequest.to, direction: 'outbound',
        max_duration_seconds: 600, reserved_credits: '0.50', stream_tariff: streamTariff,
        expires_at: new Date(Date.now() + 60_000).toISOString() })
    }
    assert.deepEqual(body, streamRequest)
    return Response.json({ ...reservation, call_sid: streamRequest.call_sid })
  } })
  assert.deepEqual((await service.quote(streamQuote)).stream_tariff, streamTariff)
  assert.equal((await service.stream(streamRequest)).call_sid, streamRequest.call_sid)
  assert.deepEqual(paths, [BILLING_VOICE_PATHS.quote, BILLING_VOICE_PATHS.stream])

  const noTariff = uoaVoiceBilling({ env: settings, fetchImpl: async () =>
    Response.json({ id: 'quote-1', grant_id: quoteRequest.grant_id,
      from: quoteRequest.from, to: quoteRequest.to, direction: 'outbound',
      max_duration_seconds: 600, reserved_credits: '0.50', stream_tariff: null,
      expires_at: new Date(Date.now() + 60_000).toISOString() }) })
  await assert.rejects(noTariff.quote(streamQuote), { code: 'UOA_BILLING_RESPONSE_INVALID' })
  const wrongCall = uoaVoiceBilling({ env: settings, fetchImpl: async () =>
    Response.json({ ...reservation, call_sid: `CA${'3'.repeat(32)}` }) })
  await assert.rejects(wrongCall.stream(streamRequest), { code: 'UOA_BILLING_RESPONSE_INVALID' })
})

test('mismatched Voice reservations and malformed prepaid refusals fail closed', async () => {
  const service = uoaVoiceBilling({ env: settings, fetchImpl: async () =>
    Response.json({ ...reservation, dispatch_id: 'different' }) })
  await assert.rejects(service.reserve(reservationRequest), { code: 'UOA_BILLING_RESPONSE_INVALID' })
  const exact = { code: 'BILLING_VOICE_INSUFFICIENT_CREDITS',
    reason: 'insufficient_prepaid_credits', can_dispatch: false }
  const response = (body: object) => Response.json(body, { status: 402 })
  assert.equal((await uoaBillingRefusal(response(exact), BILLING_VOICE_PATHS.reserve)).code,
    'BILLING_VOICE_INSUFFICIENT_CREDITS')
  assert.equal((await uoaBillingRefusal(response({ ...exact, extra: true }),
    BILLING_VOICE_PATHS.reserve)).code, 'UOA_BILLING_RESPONSE_INVALID')
})
