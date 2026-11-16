import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import { getUoaBillingAccess } from '../src/services/uoa-billing-access.js'
import { registerBillingAccessHook } from '../src/lib/billing-access-hook.js'
import { actorContext, env, prisma, subjectBody } from './uoa-billing-statement-fixtures.js'

const projection = () => ({ schema_version: 1, generated_at: new Date().toISOString(), subject: subjectBody,
  can_manage_billing: false, access: { allowed: false, status: 'payment_required', deadline: null },
  consumables: { available: false } })

test('billing access binds exact subject, current response and the lifecycle actor endpoint', async () => {
  let value: unknown = projection()
  const deps = { env, fetchImpl: (async (url, init) => {
    assert.equal(new URL(String(url)).pathname, '/billing/v1/organisation/access')
    assert.equal(new Headers(init?.headers).get('x-uoa-app-key'), env.UOA_SMS_CUSTOMER_LIFECYCLE_APP_KEY_NESSIE)
    return Response.json(value)
  }) as typeof fetch }
  assert.deepEqual(await getUoaBillingAccess(prisma() as never, actorContext as never, deps), value)
  for (const invalid of [
    { ...projection(), subject: { ...subjectBody, organisation_id: 'different' } },
    { ...projection(), generated_at: '2020-01-01T00:00:00Z' },
    { ...projection(), manager_reason: 'card_expired' },
    { ...projection(), consumables: { available: true } },
  ]) {
    value = invalid
    await assert.rejects(getUoaBillingAccess(prisma() as never, actorContext as never, deps))
  }
})

test('the API blocks ordinary session and delegated access while keeping recovery reachable', async () => {
  const app = Fastify()
  let allowed = false, unavailable = false, handled = 0
  app.addHook('preHandler', async request => { request.actorContext = actorContext as never })
  registerBillingAccessHook(app, {} as never, { readAccess: async () => {
    if (unavailable) throw new Error('upstream unavailable')
    return { ...projection(), access: { allowed, status: allowed ? 'paid' : 'payment_required', deadline: null } } as never
  } })
  app.get('/work', async () => { handled += 1; return { worked: true } })
  app.get('/recovery', { config: { sessionAuthority: 'billing' } }, async () => ({ recovered: true }))
  app.get('/identity', { config: { sessionAuthority: 'organization' } }, async () => ({ reachable: true }))
  try {
    assert.equal((await app.inject('/work')).statusCode, 402)
    assert.equal((await app.inject('/recovery')).statusCode, 200)
    assert.equal((await app.inject('/identity')).statusCode, 200)
    assert.equal(handled, 0)
    allowed = true
    assert.equal((await app.inject('/work')).statusCode, 200)
    // A check that fails is not UOA's refusal: ordinary work continues.
    unavailable = true
    assert.equal((await app.inject('/work')).statusCode, 200)
    assert.equal(handled, 2)
    unavailable = false; allowed = false
    assert.equal((await app.inject('/work')).statusCode, 402)
    assert.equal(handled, 2)
  } finally { await app.close() }
})
