import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import { getUoaBillingAccess } from '../src/services/uoa-billing-access.js'
import { registerBillingAccessHook } from '../src/lib/billing-access-hook.js'
import { invalidateUoaLiveCaches } from '@nessie/runtime'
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
  let allowed = false, unavailable = false, handled = 0, reads = 0, now = Date.parse('2026-11-16T12:00:00Z')
  app.addHook('preHandler', async request => { request.actorContext = actorContext as never })
  registerBillingAccessHook(app, {} as never, { clock: () => now, readAccess: async () => {
    reads += 1
    await new Promise(resolve => setTimeout(resolve, 5))
    if (unavailable) throw new Error('upstream unavailable')
    return { ...projection(), generated_at: new Date(now).toISOString(),
      access: { allowed, status: allowed ? 'paid' : 'payment_required', deadline: null } } as never
  } })
  app.get('/work', async () => { handled += 1; return { worked: true } })
  app.get('/recovery', { config: { sessionAuthority: 'billing' } }, async () => ({ recovered: true }))
  app.get('/bootstrap', { config: { billingRecovery: true } }, async () => ({ reachable: true }))
  app.post('/bootstrap', { config: { billingRecovery: true } }, async () => { handled += 1; return {} })
  app.get('/identity', { config: { sessionAuthority: 'organization' } }, async () => ({ reachable: true }))
  app.post('/heartbeat', { config: { presenceOnly: true } }, async () => ({ seen: true }))
  try {
    // A heartbeat only records presence: it is not paused work and asks UOA nothing.
    assert.equal((await app.inject({ method: 'POST', url: '/heartbeat' })).statusCode, 200)
    assert.equal(reads, 0)
    assert.equal((await app.inject('/work')).statusCode, 402)
    assert.equal((await app.inject('/recovery')).statusCode, 200)
    assert.equal((await app.inject('/identity')).statusCode, 200)
    assert.equal((await app.inject('/bootstrap')).statusCode, 200)
    assert.equal((await app.inject({ method: 'POST', url: '/bootstrap' })).statusCode, 402)
    assert.equal(handled, 0)
    // A held answer is never reused: the first read after payment lets the person back in.
    allowed = true
    assert.equal((await app.inject('/work')).statusCode, 200)
    // Past the projection's freshness, a check that fails is not UOA's refusal: ordinary work continues.
    now += 30_001
    unavailable = true
    assert.equal((await app.inject('/work')).statusCode, 200)
    assert.equal(handled, 2)
    unavailable = false; allowed = false
    assert.equal((await app.inject('/work')).statusCode, 402)
    assert.equal(handled, 2)
  } finally { await app.close() }
})

test('a page of parallel requests makes one UOA billing read, reused only within its freshness', async () => {
  const app = Fastify()
  let reads = 0, allowed = true, now = Date.parse('2026-11-16T12:00:00Z'), generatedAt = now
  let actor: unknown = actorContext
  app.addHook('preHandler', async request => { request.actorContext = actor as never })
  registerBillingAccessHook(app, {} as never, { clock: () => now, readAccess: async () => {
    reads += 1
    await new Promise(resolve => setTimeout(resolve, 5))
    return { ...projection(), generated_at: new Date(generatedAt).toISOString(),
      access: { allowed, status: allowed ? 'paid' : 'payment_required', deadline: null } } as never
  } })
  app.get('/work', async () => ({ worked: true }))
  try {
    const wave = await Promise.all(Array.from({ length: 25 }, () => app.inject('/work')))
    assert.deepEqual(new Set(wave.map(response => response.statusCode)), new Set([200]))
    assert.equal(reads, 1, 'concurrent requests of one subject share one read')
    now += 29_000
    assert.equal((await app.inject('/work')).statusCode, 200)
    assert.equal(reads, 1, 'an allowed answer is reused inside its window')
    // UOA's projection bounds the window, not the read: an older answer expires sooner.
    now += 1_001; generatedAt = now - 25_000
    assert.equal((await app.inject('/work')).statusCode, 200)
    assert.equal(reads, 2)
    now += 5_001
    allowed = false
    assert.equal((await app.inject('/work')).statusCode, 402)
    assert.equal(reads, 3)
    assert.equal((await app.inject('/work')).statusCode, 402)
    assert.equal(reads, 4, 'a held answer is asked again')
    // Another subject, credential epoch or custody never shares an answer.
    allowed = true; generatedAt = now
    assert.equal((await app.inject('/work')).statusCode, 200)
    assert.equal(reads, 5)
    actor = { ...actorContext, actionContext: { ...actorContext.actionContext,
      uoaIdentity: { ...actorContext.actionContext.uoaIdentity, tokenVersion: 8 } } }
    assert.equal((await app.inject('/work')).statusCode, 200)
    assert.equal(reads, 6)
    // A UOA revocation signal drops held answers.
    invalidateUoaLiveCaches('uoa-org')
    assert.equal((await app.inject('/work')).statusCode, 200)
    assert.equal(reads, 7)
  } finally { await app.close() }
})

test('single-team MCP credentials are gated at the hook while multi-team credentials defer to target-team admission', async () => {
  const app = Fastify()
  let reads = 0
  let credential: { allTeams: boolean; hasAdditionalTeams?: boolean } = { allTeams: false, hasAdditionalTeams: false }
  app.addHook('preHandler', async request => {
    request.actorContext = actorContext as never
    request.agentCredential = credential as never
  })
  registerBillingAccessHook(app, {} as never, {
    readAccess: async () => {
      reads += 1
      return { ...projection(), access: { allowed: false, status: 'payment_required', deadline: null } } as never
    },
  })
  app.post('/mcp', { config: { agentCredential: true } }, async () => ({ ok: true }))
  try {
    // Single-team credential: blocked immediately with HTTP 402.
    const single = await app.inject({ method: 'POST', url: '/mcp' })
    assert.equal(single.statusCode, 402)
    assert.equal(single.json().error.code, 'BILLING_ACCESS_REQUIRED')
    assert.equal(reads, 1)

    // allTeams credential: hook defers billing check to target-team admission inside mcp-endpoint.
    credential = { allTeams: true, hasAdditionalTeams: false }
    const allTeams = await app.inject({ method: 'POST', url: '/mcp' })
    assert.equal(allTeams.statusCode, 200)
    assert.equal(reads, 1)

    // Explicit multi-team credential: hook also defers to target-team admission.
    credential = { allTeams: false, hasAdditionalTeams: true }
    const multiTeam = await app.inject({ method: 'POST', url: '/mcp' })
    assert.equal(multiTeam.statusCode, 200)
    assert.equal(reads, 1)
  } finally { await app.close() }
})
