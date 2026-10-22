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
    return [{ id: 'team-local', project: { organizationId: 'org-local' } }]
  } } } as unknown as PrismaClient
  const publishWs = async (...args: unknown[]) => { messages.push(args) }
  const event = { id: '00000000-0000-4000-8000-000000000001', version: 1 as const,
    type: 'person.changed' as const, occurredAt: new Date(now).toISOString(),
    domain: 'app.example.com', organizationId: 'org-uoa', teamId: 'team-uoa', subject: 'uoa-subject' }
  const input = { event, domain: event.domain, prisma, realtime: { publishWs } }
  await acceptUoaDirectoryEvent(input)
  await acceptUoaDirectoryEvent(input)
  assert.equal(queries.length, 2)
  assert.deepEqual(messages[0], messages[1])
  assert.deepEqual((messages[0] as unknown[])[1], { event: 'directory.updated',
    data: { kind: 'person', id: 'uoa-subject' }, ts: event.occurredAt,
    idempotencyKey: `uoa-directory:${event.id}:team-local` })
  await assert.rejects(acceptUoaDirectoryEvent({ ...input, domain: 'another.example.com' }))
  assert.equal(messages.length, 2)
})

test('directory intake does not disclose an unknown organization/team to other teams', async () => {
  const messages: unknown[] = []
  await acceptUoaDirectoryEvent({ domain: 'app.example.com', event: { id: 'id', version: 1,
    type: 'person.changed', occurredAt: new Date(now).toISOString(), domain: 'app.example.com',
    organizationId: 'foreign-org', teamId: 'foreign-team', subject: 'subject' },
  prisma: { team: { findMany: async () => [] } } as unknown as PrismaClient,
  realtime: { publishWs: async (...args: unknown[]) => { messages.push(args) } } })
  assert.equal(messages.length, 0)
})
