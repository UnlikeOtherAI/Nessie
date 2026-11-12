import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import { createUoaAssuranceResolver, encryptWithKeyRing, toEncryptionKeyRing } from '@nessie/runtime'
import { mockPinnedFetch } from '../../packages/runtime/test/mock-pinned-fetch.js'
import { registerInferenceModelCatalogRoutes } from '../src/routes/inference-model-catalog.js'
import { actorContext, env, prisma, subjectBody } from './uoa-billing-statement-fixtures.js'

test('model-price route uses instance custody and rejects revoked or mismatched assurance', async t => {
  mockPinnedFetch(t)
  const values = { ...env, UOA_DOMAIN: 'api.nessie.example', LEDGER_PUBLIC_URL: 'https://8.8.8.8' }
  const previous = Object.fromEntries(Object.keys(values).map(key => [key, process.env[key]]))
  Object.assign(process.env, values)
  t.after(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value
    }
  })
  const key = toEncryptionKeyRing('isolated-model-price-assurance-test')
  const assuranceCredentialId = randomUUID()
  let stored = { id: assuranceCredentialId, subject: 'uoa-user', organizationId: 'uoa-org', teamId: 'uoa-team',
    tokenVersion: 7, clientDomain: values.UOA_DOMAIN, expiresAt: new Date(Date.now() + 60_000),
    revokedAt: null as Date | null, ...encryptWithKeyRing(key, 'uoa.assurance', 'test-price-proof') }
  const assuranceResolver = createUoaAssuranceResolver(
    { uoaAssuranceCredential: { findUnique: async () => stored } } as never, key)
  const actor = { ...actorContext, actionContext: { ...actorContext.actionContext,
    uoaIdentity: { ...actorContext.actionContext.uoaIdentity, assuranceCredentialId } } }
  const pair = { provider: 'deepseek', model: 'test-model' }
  let quotes = 0
  t.mock.method(globalThis, 'fetch', async (url: URL, init: RequestInit) => {
    if (!String(url).includes('/billing/v1/model-prices')) return Response.json({ data: [{
      id: pair.model, kind: 'service', service: { id: pair.provider, name: 'DeepSeek' },
      endpoints: ['chat/completions'], pricing: { currency: 'USD', unit: 'tokens', input_price: 1 },
    }] })
    quotes++
    const assertion = new Headers(init.headers).get('x-uoa-actor')!
    const claims = JSON.parse(Buffer.from(assertion.split('.')[1]!, 'base64url').toString())
    assert.equal(claims.assurance_ref, 'test-price-proof')
    assert.equal(claims.assuranceCredentialId, undefined)
    return Response.json({ ...subjectBody, currency: 'credits', basis: 'per_million_tokens', advisory: true,
      payment_collection_enabled: false, issued_at: new Date().toISOString(),
      expires_at: new Date(Date.now() + 60_000).toISOString(), models: [{ ...pair, status: 'available',
        reason: null, input: '1300', output: null, cached_input: null,
        updated_at: new Date().toISOString(), dimensions: [] }] })
  })
  const app = Fastify({ logger: false })
  t.after(() => app.close())
  registerInferenceModelCatalogRoutes(app, {
    config: { apiKey: 'test-ledger-key', baseUrl: 'https://8.8.8.8/v1/openai' }, ledgerIdentity: null,
    authorize: async () => { throw new Error('Not an evaluation') }, prisma: prisma() as never,
    requireActorContext: () => actor as never, requireOrgAdmin: () => true, assuranceResolver,
  })
  const request = () => app.inject({ method: 'POST', url: '/api/inference/model-prices', payload: { models: [pair] } })
  const valid = await request()
  assert.equal(valid.statusCode, 200, valid.body)
  assert.equal(quotes, 1)
  stored = { ...stored, revokedAt: new Date() }
  assert.ok((await request()).statusCode >= 400)
  stored = { ...stored, revokedAt: null, teamId: 'another-team' }
  assert.ok((await request()).statusCode >= 400)
  assert.equal(quotes, 1)
})
