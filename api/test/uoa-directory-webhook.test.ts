import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { acceptUoaDirectoryEvent, verifyUoaDirectorySignature } from '../src/services/uoa-directory-webhook.js'

const secret = 'test-only-dedicated-uoa-secret-at-least32'
const rawBody = Buffer.from('{"subject":"a"}')
const timestamp = '1792670400'
const now = Number(timestamp) * 1_000
const signature = createHmac('sha256', secret).update(`${timestamp}.`).update(rawBody).digest('hex')
const localTeamId = '33333333-3333-4333-8333-333333333333'
const localOrgId = '22222222-2222-4222-8222-222222222222'
const mappedTeam = { id: localTeamId, project: { organizationId: localOrgId } }

test('directory intake authenticates bytes and rejects stale, future, malformed and wrong-secret requests', () => {
  const input = { rawBody, timestamp, signature, secret, now }
  assert.equal(verifyUoaDirectorySignature(input), true)
  assert.equal(verifyUoaDirectorySignature({ ...input, rawBody: Buffer.from('{}') }), false)
  assert.equal(verifyUoaDirectorySignature({ ...input, secret: 'different-dedicated-secret-long-enough' }), false)
  assert.equal(verifyUoaDirectorySignature({ ...input, now: now + 301_000 }), false)
  assert.equal(verifyUoaDirectorySignature({ ...input, now: now - 301_000 }), false)
  assert.equal(verifyUoaDirectorySignature({ ...input, timestamp: [timestamp] }), false)
  assert.equal(verifyUoaDirectorySignature({ ...input, signature: 'wrong' }), false)
})

test('directory intake publishes exact mapped teams with stable retry keys and no profile payload', async () => {
  const queries: unknown[] = []
  const messages: unknown[] = []
  const prisma = { team: { findMany: async (query: unknown) => {
    queries.push(query)
    return [mappedTeam]
  } } } as unknown as PrismaClient
  const publishWs = async (...args: unknown[]) => { messages.push(args) }
  const changed: Array<string | null> = []
  const publishUoaChange = async (organizationId: string | null) => { changed.push(organizationId) }
  const event = { id: '00000000-0000-4000-8000-000000000001', version: 1 as const,
    type: 'person.changed' as const, occurredAt: new Date(now).toISOString(),
    domain: 'app.example.com', organizationId: 'org-uoa', teamId: 'team-uoa', subject: 'uoa-subject' }
  const input = { event, domain: event.domain, prisma, realtime: { publishWs, publishUoaChange } }
  await acceptUoaDirectoryEvent(input)
  await acceptUoaDirectoryEvent(input)
  assert.equal(queries.length, 2)
  // Every process is told to drop the decisions it holds for exactly this UOA organisation.
  assert.deepEqual(changed, ['org-uoa', 'org-uoa'])
  assert.deepEqual(messages[0], messages[1])
  assert.deepEqual((messages[0] as unknown[])[1], { event: 'directory.updated',
    data: { kind: 'person', id: 'uoa-subject' }, ts: event.occurredAt,
    idempotencyKey: `uoa-directory:${event.id}:${localTeamId}` })
  await assert.rejects(acceptUoaDirectoryEvent({ ...input, domain: 'another.example.com' }))
  assert.equal(messages.length, 2)
})

test('directory intake does not disclose an unknown organization/team to other teams', async () => {
  const messages: unknown[] = []
  await acceptUoaDirectoryEvent({ domain: 'app.example.com', event: { id: 'id', version: 1,
    type: 'person.changed', occurredAt: new Date(now).toISOString(), domain: 'app.example.com',
    organizationId: 'foreign-org', teamId: 'foreign-team', subject: 'subject' },
  prisma: { team: { findMany: async () => [] } } as unknown as PrismaClient,
  realtime: { publishWs: async (...args: unknown[]) => { messages.push(args) }, publishUoaChange: async () => {} } })
  assert.equal(messages.length, 0)
})

test('HTTP directory intake preserves signed formatting, refuses invalid delivery and keeps retry identity stable', async (t) => {
  const { default: Fastify } = await import('fastify')
  const { registerRawBodyJsonParser } = await import('../src/lib/raw-body-json-parser.js')
  const { registerUoaDirectoryWebhook } = await import('../src/routes/uoa-directory-webhook.js')
  const app = Fastify()
  t.after(() => app.close())
  registerRawBodyJsonParser(app)
  const messages: unknown[] = []
  registerUoaDirectoryWebhook(app, {
    prisma: { team: { findMany: async () => [mappedTeam] } } as unknown as PrismaClient,
    realtimeHub: { publishWs: async (...args: unknown[]) => { messages.push(args) },
      publishUoaChange: async () => {} } as never,
  }, { secret, domain: 'app.example.com' })
  const payload = '{\n "id":"00000000-0000-4000-8000-000000000001", "version":1, "type":"person.changed",'
    + ' "occurredAt":"2026-10-22T12:00:00.000Z", "domain":"app.example.com",'
    + ' "organizationId":"org-uoa", "teamId":"team-uoa", "subject":"subject"\n}'
  const deliveryTime = String(Math.floor(Date.now() / 1_000))
  const digest = createHmac('sha256', secret).update(`${deliveryTime}.${payload}`).digest('hex')
  const inject = (body: string, signed: string) => app.inject({ method: 'POST', url: '/api/auth/uoa/directory-webhook',
    headers: { 'content-type': 'application/json', 'x-uoa-timestamp': deliveryTime, 'x-uoa-signature': signed }, payload: body })
  assert.equal((await inject(payload, 'wrong')).statusCode, 403)
  assert.equal((await inject(payload + ' ', digest)).statusCode, 403)
  assert.equal(messages.length, 0)
  assert.equal((await inject(payload, digest)).statusCode, 204)
  assert.equal((await inject(payload, digest)).statusCode, 204)
  assert.deepEqual(messages[0], messages[1])
  const wrongDomain = payload.replace('app.example.com', 'another.example.com')
  const wrongDigest = createHmac('sha256', secret).update(`${deliveryTime}.${wrongDomain}`).digest('hex')
  assert.equal((await inject(wrongDomain, wrongDigest)).statusCode, 403)
  assert.equal(messages.length, 2)
})

test('the signed app-scope endpoint classifies exact pairs, including a family awaiting local materialization', async (t) => {
  const { default: Fastify } = await import('fastify')
  const { registerRawBodyJsonParser } = await import('../src/lib/raw-body-json-parser.js')
  const { registerUoaDirectoryWebhook } = await import('../src/routes/uoa-directory-webhook.js')
  const app = Fastify()
  t.after(() => app.close())
  registerRawBodyJsonParser(app)
  const prisma = {
    scopedSetting: { findMany: async () => [
      { value: 'family', team: { externalOrgId: 'family-org', externalTeamId: 'family-team' } },
    ] },
    auditLog: { findMany: async () => [
      { resourceId: 'pending-org', metadata: { externalTeamId: 'pending-team', name: 'Private label' } },
    ] },
  } as unknown as PrismaClient
  registerUoaDirectoryWebhook(app, { prisma, realtimeHub: {} as never }, { secret, domain: 'app.example.com' })
  const teams = [
    { orgId: 'family-org', teamId: 'family-team' },
    { orgId: 'pending-org', teamId: 'pending-team' },
    { orgId: 'pending-org', teamId: 'another-team' },
    { orgId: 'different-org', teamId: 'family-team' },
  ]
  const payload = JSON.stringify({ type: 'team.interfaces', version: 1, domain: 'app.example.com', teams })
  const timestamp = String(Math.floor(Date.now() / 1_000))
  const digest = createHmac('sha256', secret).update(timestamp + '.' + payload).digest('hex')
  const inject = (signed: string) => app.inject({ method: 'POST', url: '/api/auth/uoa/team-interfaces',
    headers: { 'content-type': 'application/json', 'x-uoa-timestamp': timestamp, 'x-uoa-signature': signed }, payload })
  assert.equal((await inject('wrong')).statusCode, 403)
  const response = await inject(digest)
  assert.equal(response.statusCode, 200)
  assert.deepEqual(response.json(), { teams: teams.map((team, index) => ({
    ...team, interface: index < 2 ? 'family' : 'work',
  })) })
})
