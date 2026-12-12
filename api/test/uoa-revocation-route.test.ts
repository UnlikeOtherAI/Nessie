import assert from 'node:assert/strict'
import { createHmac, randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import { PrismaClient } from '@prisma/client'
import { registerRawBodyJsonParser } from '../src/lib/raw-body-json-parser.js'
import { registerUoaRevocationRoutes } from '../src/routes/uoa-revocations.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('signed intake persists original-byte delivery once and refuses a conflicting replay', async (t) => {
  const prisma = new PrismaClient()
  const app = Fastify()
  const domain = `intake-${randomUUID()}.example`
  const secret = 'a-dedicated-test-consumer-secret-of-at-least-forty-three-bytes'
  registerRawBodyJsonParser(app)
  const changed: Array<string | null> = []
  registerUoaRevocationRoutes(app, { prisma, realtimeHub: { publishUoaChange: async (organizationId) => {
    changed.push(organizationId)
  } } }, { UOA_DOMAIN: domain,
    UOA_REVOCATION_KEYS: JSON.stringify({ current: secret }) })
  t.after(async () => {
    await app.close()
    await prisma.operationReceipt.deleteMany({ where: { scopeKind: 'uoa_revocation_receipt', scopeId: domain } })
    await prisma.$disconnect()
  })
  const event = { id: randomUUID(), schema_version: 1, revision: 1, occurred_at: new Date().toISOString(),
    client_domain: domain, scope: 'user', user_id: 'stable-person' }
  const body = JSON.stringify({ version: 1, audience: domain, event }, null, 2)
  const headersFor = (raw: string) => {
    const timestamp = String(Math.floor(Date.now() / 1000))
    return { 'content-type': 'application/json', 'x-uoa-revocation-key-id': 'current',
      'x-uoa-revocation-timestamp': timestamp,
      'x-uoa-revocation-signature': createHmac('sha256', secret).update(`${timestamp}.`).update(raw).digest('hex') }
  }
  const invalid = await app.inject({ method: 'POST', url: '/api/auth/uoa/revocations',
    payload: body, headers: { ...headersFor(body), 'x-uoa-revocation-signature': 'f'.repeat(64) } })
  assert.equal(invalid.statusCode, 401)
  assert.equal(await prisma.operationReceipt.count({ where: { scopeKind: 'uoa_revocation_receipt', scopeId: domain } }), 0)
  for (let retry = 0; retry < 2; retry++) {
    const accepted = await app.inject({ method: 'POST', url: '/api/auth/uoa/revocations',
      payload: body, headers: headersFor(body) })
    assert.equal(accepted.statusCode, 202)
    assert.deepEqual(accepted.json(), { ok: true, version: 1, event_id: event.id })
  }
  assert.equal(await prisma.operationReceipt.count({ where: { scopeKind: 'uoa_revocation_receipt', scopeId: domain } }), 1)
  // A person-wide event names no organisation: every process drops every held decision.
  assert.deepEqual(changed, [null, null])
  const conflict = JSON.stringify({ version: 1, audience: domain, event: { ...event, user_id: 'another-person' } })
  const refused = await app.inject({ method: 'POST', url: '/api/auth/uoa/revocations',
    payload: conflict, headers: headersFor(conflict) })
  assert.equal(refused.statusCode, 409)
  const receipt = await prisma.operationReceipt.findUniqueOrThrow({
    where: { scopeKind_scopeId_operationKey: { scopeKind: 'uoa_revocation_receipt', scopeId: domain, operationKey: event.id } },
  })
  assert.deepEqual(receipt.payload, event)
  assert.equal(receipt.appliedAt, null)
})
