import assert from 'node:assert/strict'
import test from 'node:test'
import { ModelCustomerPricesRequestSchema } from '@nessie/schemas'
import { quoteModelCustomerPrices } from '../src/services/model-customer-pricing.js'
import { createUoaBillingClient, UoaBillingError, type UoaBillingClient } from '../src/services/uoa-billing-client.js'
import { actorContext, env, prisma, subjectBody } from './uoa-billing-statement-fixtures.js'

const now = Date.parse('2026-10-22T12:00:00.000Z')
const subject = { organizationId: 'org', teamId: 'team', userId: 'user', tokenVersion: 3 }
const pair = { provider: 'deepseek', model: 'deepseek-flash' }
const card = { ...pair, pricing: { currency: 'USD', input_price: 1 } }
const rate = { ...pair, status: 'available', reason: null, input: '1300', output: null,
  cached_input: null, updated_at: '2026-10-22T10:00:00.000Z', dimensions: [] }
const response = { product: 'nessie', organisation_id: 'org', team_id: 'team', user_id: 'user',
  currency: 'credits', basis: 'per_million_tokens', advisory: true,
  payment_collection_enabled: false,
  issued_at: new Date(now).toISOString(), expires_at: new Date(now + 300_000).toISOString(), models: [rate] }
const client = (value: unknown, posts: unknown[] = []) => ({ subject,
  post: async (path: string, body: unknown) => { posts.push({ path, body }); return value },
}) as unknown as UoaBillingClient

test('only backend Ledger cards reach UOA and only customer rates return', async () => {
  const posts: unknown[] = []
  const result = await quoteModelCustomerPrices({ client: client(response, posts), models: [pair], cards: [card], now })
  assert.deepEqual(posts, [{ path: '/billing/v1/model-prices', body: {
    product: 'nessie', organisation_id: 'org', team_id: 'team', user_id: 'user', models: [card],
  } }])
  assert.deepEqual(result, { expiresAt: response.expires_at, paymentCollectionEnabled: false, models: [rate] })
  const browserPrice = ModelCustomerPricesRequestSchema.safeParse({
    models: [{ ...pair, pricing: { input_price: 0 } }],
  })
  assert.equal(browserPrice.success, false)
})

test('unknown and duplicate selections cannot solicit an invented estimate', async () => {
  const posts: unknown[] = []
  for (const models of [[{ ...pair, model: 'not-listed' }], [pair, pair]]) {
    await assert.rejects(quoteModelCustomerPrices({ client: client(response, posts), models, cards: [card], now }))
  }
  assert.deepEqual(posts, [])
})

test('refuses wrong product, subject, pair, units, expiry and private extra fields', async () => {
  for (const invalid of [
    { ...response, product: 'other' }, { ...response, organisation_id: 'other' },
    { ...response, team_id: 'other' }, { ...response, user_id: 'other' },
    { ...response, models: [{ ...rate, provider: 'other' }] }, { ...response, models: [] },
    { ...response, basis: 'per_token' }, { ...response, expires_at: new Date(now).toISOString() },
    { ...response, expires_at: new Date(now + 600_000).toISOString() },
    { ...response, models: [{ ...rate, markup_bps: 3000 }] },
  ]) {
    await assert.rejects(quoteModelCustomerPrices({ client: client(invalid), models: [pair], cards: [card], now }))
  }
})

test('the real billing transport signs model prices for the lifecycle key and exact endpoint', async () => {
  const lifecycleKey = `uoa_app_${'l'.repeat(32)}`
  let sent = 0
  const realClient = await createUoaBillingClient(prisma() as never, actorContext as never, {
    env: { ...env, UOA_SMS_CUSTOMER_LIFECYCLE_APP_KEY_NESSIE: lifecycleKey },
    fetchImpl: (async (url: string | URL, init?: RequestInit) => {
      sent += 1
      const endpoint = 'https://1.1.1.1/billing/v1/model-prices'
      const headers = new Headers(init?.headers)
      const actor = headers.get('x-uoa-actor') ?? ''
      const payload = JSON.parse(Buffer.from(actor.split('.')[1] ?? '', 'base64url').toString('utf8')) as
        Record<string, unknown>
      assert.equal(url.toString(), endpoint)
      assert.equal(headers.get('x-uoa-app-key'), lifecycleKey)
      assert.equal(payload.aud, endpoint)
      assert.deepEqual(JSON.parse(String(init?.body)), { ...subjectBody, models: [card] })
      return Response.json({ ...response, ...subjectBody })
    }) as typeof fetch,
  })
  assert.equal((await quoteModelCustomerPrices({ client: realClient, models: [pair], cards: [card], now }))
    .models[0]?.input, '1300')
  assert.equal(sent, 1)
})

test('model prices refuse a missing lifecycle key before sending any request', async () => {
  let sent = 0
  const realClient = await createUoaBillingClient(prisma() as never, actorContext as never, {
    env: { ...env, UOA_SMS_CUSTOMER_LIFECYCLE_APP_KEY_NESSIE: undefined },
    fetchImpl: (async () => { sent += 1; return Response.json(response) }) as typeof fetch,
  })
  await assert.rejects(quoteModelCustomerPrices({ client: realClient, models: [pair], cards: [card], now }),
    (error: unknown) => error instanceof UoaBillingError && error.code === 'UOA_BILLING_UNCONFIGURED')
  assert.equal(sent, 0)
})
