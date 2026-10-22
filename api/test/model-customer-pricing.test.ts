import assert from 'node:assert/strict'
import test from 'node:test'
import { ModelCustomerPricesRequestSchema } from '@nessie/schemas'
import { quoteModelCustomerPrices } from '../src/services/model-customer-pricing.js'
import type { UoaBillingClient } from '../src/services/uoa-billing-client.js'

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
