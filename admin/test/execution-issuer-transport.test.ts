import assert from 'node:assert/strict'
import test from 'node:test'
import { createApiClient } from '@nessie/client-core'
import { T3ExecutionIssuerReviewSchema } from '@nessie/schemas/t3-session/execution-issuer'
import { createT3ExecutionIssuerTransport } from '../src/facades/executors/t3-session/execution-issuer-transport'
import { activateTeamContent, retireTeamContent } from '../src/lib/team-content-context'
import { executorId, enrollmentId, offerId, requestId, review, offer, approval } from './support/execution-issuer-fixture'

const root = '/api/v1/executors/t3/execution/issuer-enrollments'
const fixture = () => {
  activateTeamContent({ apiOrigin: 'https://api.example', userId: 'synthetic', organizationId: 'org', teamId: 'team' })
  const lifetime = new AbortController()
  const transport = createT3ExecutionIssuerTransport(createApiClient({ baseUrl: 'https://api.example', token: 'fixture' }),
    executorId, lifetime.signal)
  return { lifetime, transport }
}

test('browser review schema refuses mixed enrollment, key, executor, and origin identities', () => {
  for (const change of [{ enrollmentId: 'd'.repeat(64) }, { keyId: 'd'.repeat(64) },
    { challenge: { ...review.challenge, executorId: requestId } },
    { challenge: { ...review.challenge, pairedOrigin: 'https://other.example' } }]) {
    assert.equal(T3ExecutionIssuerReviewSchema.safeParse({ ...review, ...change }).success, false)
  }
})

test('current selected computer discovery and return list use the canonical HTTP APIs', async t => {
  const { transport } = fixture()
  const paths: string[] = []
  t.mock.method(globalThis, 'fetch', async url => {
    const path = new URL(String(url)).pathname; paths.push(String(url))
    return Response.json({ data: path.endsWith('issuer-offers') ? [offer] : [review] })
  })
  assert.deepEqual(await transport.discover(), [offer])
  assert.deepEqual(await transport.list(), [review])
  assert.deepEqual(paths, [`https://api.example/api/v1/executors/t3/execution/issuer-offers?executorId=${executorId}`,
    `https://api.example${root}?executorId=${executorId}`])
})

test('uncertain creation can retry only the original explicit request ID and exact offered descriptor', async t => {
  const { transport } = fixture()
  const bodies: unknown[] = []
  t.mock.method(globalThis, 'fetch', async (_url, init?: RequestInit) => {
    if (init?.method !== 'POST') return Response.json({ data: [offer] })
    bodies.push(JSON.parse(String(init.body)))
    if (bodies.length === 1) throw new Error('connection lost after dispatch')
    return Response.json({ data: review })
  })
  const input = { offerId, requestId }
  await assert.rejects(transport.request(input))
  assert.equal((await transport.request(input)).enrollmentId, enrollmentId)
  assert.deepEqual(bodies, [input, input])
})

test('wrong computer and wrong enrollment preflight responses prevent approval and revocation dispatch', async t => {
  const { transport } = fixture()
  let writes = 0
  let wrong: unknown = { ...review, descriptor: { ...review.descriptor, executorId: requestId },
    challenge: { ...review.challenge, executorId: requestId } }
  t.mock.method(globalThis, 'fetch', async (_url, init?: RequestInit) => {
    if (init?.method !== 'GET') writes++
    return Response.json({ data: wrong })
  })
  await assert.rejects(transport.approve(enrollmentId, approval))
  await assert.rejects(transport.revoke(enrollmentId))
  wrong = { ...review, enrollmentId: offerId, challenge: { ...review.challenge, enrollmentId: offerId } }
  await assert.rejects(transport.verification(enrollmentId))
  assert.equal(writes, 0)
})

test('page and team retirement during preflight prevent every human mutation', async t => {
  for (const boundary of ['page', 'team'] as const) for (const method of ['request', 'verification', 'approve', 'revoke'] as const) {
    const { transport, lifetime } = fixture()
    let writes = 0
    t.mock.method(globalThis, 'fetch', async (url, init?: RequestInit) => {
      if (init?.method !== 'GET') writes++
      if (boundary === 'page') lifetime.abort(); else retireTeamContent()
      return Response.json({ data: String(url).includes('issuer-offers') ? [offer] : review })
    })
    const operation = method === 'request' ? transport.request({ offerId, requestId })
      : method === 'approve' ? transport.approve(enrollmentId, approval) : transport[method](enrollmentId)
    await assert.rejects(operation, { name: 'AbortError' })
    assert.equal(writes, 0, `${boundary}/${method}`)
  }
})

test('retiring after dispatch cancels the actual mutation signal and never presents a late success', async t => {
  for (const method of ['request', 'verification', 'approve', 'revoke'] as const) {
    const { transport, lifetime } = fixture()
    let writes = 0
    t.mock.method(globalThis, 'fetch', async (url, init?: RequestInit) => {
      if (init?.method === 'GET') return Response.json({ data: String(url).includes('issuer-offers') ? [offer] : review })
      writes++; lifetime.abort()
      assert.equal(init?.signal?.aborted, true)
      return Response.json({ data: String(url).endsWith('/verification')
        ? { challengeId: requestId, expiresAt: review.expiresAt, twoFactorRequired: true } : review })
    })
    const operation = method === 'request' ? transport.request({ offerId, requestId })
      : method === 'approve' ? transport.approve(enrollmentId, approval) : transport[method](enrollmentId)
    await assert.rejects(operation, { name: 'AbortError' })
    assert.equal(writes, 1)
  }
})

test('approval uses genuine UOA-shaped input and displays the subsequent current read, never callback readiness', async t => {
  const { transport } = fixture()
  const calls: { method: string; path: string; body?: unknown }[] = []
  t.mock.method(globalThis, 'fetch', async (url, init?: RequestInit) => {
    calls.push({ method: init!.method!, path: new URL(String(url)).pathname,
      ...(init?.body ? { body: JSON.parse(String(init.body)) } : {}) })
    return Response.json({ data: { ...review, status: init?.method === 'POST' ? 'active' : 'revoked' } })
  })
  assert.equal((await transport.approve(enrollmentId, approval)).status, 'revoked')
  assert.deepEqual(calls, [{ method: 'GET', path: `${root}/${enrollmentId}` },
    { method: 'POST', path: `${root}/${enrollmentId}/approve`, body: approval },
    { method: 'GET', path: `${root}/${enrollmentId}` }])
})

test('denied discovery stays denied; reads require an admitted team and strict canonical IDs', async t => {
  const { transport } = fixture()
  let calls = 0
  t.mock.method(globalThis, 'fetch', async () => {
    calls++; return Response.json({ error: { code: 'SCOPE_ENTITLEMENT_DENIED', message: 'Denied' } }, { status: 403 })
  })
  await assert.rejects(transport.discover())
  await assert.rejects(transport.read('../other'))
  assert.equal(calls, 1)
  retireTeamContent()
  await assert.rejects(transport.list(), { name: 'AbortError' })
  assert.equal(calls, 1)
})
