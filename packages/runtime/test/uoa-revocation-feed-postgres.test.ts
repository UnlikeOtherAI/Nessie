import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { pullUoaRevocations } from '../src/uoa-revocation-feed.js'
import { UoaOrgRequestRejectedError } from '../src/uoa-org-request.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('expired cursor checkpoints before rechecking and preserves events arriving during recovery', async (t) => {
  const prisma = new PrismaClient()
  const domain = `feed-${randomUUID()}.example`
  const settings = { sourceDomain: domain, authBaseUrl: 'https://auth.example', clientSecret: 'unused',
    configUrl: 'https://nessie.example/config', kid: 'test', privateKeyPem: 'unused' }
  t.after(async () => {
    await prisma.uoaRevocationReceipt.deleteMany({ where: { clientDomain: domain } })
    await prisma.uoaRevocationFeedState.deleteMany({ where: { clientDomain: domain } })
    await prisma.uoaAssuranceCredential.deleteMany({ where: { clientDomain: domain } })
    await prisma.$disconnect()
  })
  await prisma.uoaRevocationFeedState.create({ data: { clientDomain: domain, cursor: 'expired' } })
  await prisma.uoaAssuranceCredential.create({ data: { id: randomUUID(), assuranceId: randomUUID(),
    clientDomain: domain, organizationId: 'org-a', teamId: 'team-a', tokenVersion: 1, subject: 'person-a',
    ciphertext: 'test', iv: 'test', authTag: 'test', expiresAt: new Date(Date.now() + 60_000) } })
  const calls: string[] = []
  const duringWalk = { id: randomUUID(), schema_version: 1, revision: 2,
    occurred_at: new Date().toISOString(), scope: 'team', client_domain: domain, org_id: 'org-a', team_id: 'team-a' }
  let upstreamUnavailable = true
  const deps: NonNullable<Parameters<typeof pullUoaRevocations>[2]> = {
    request: async (_settings, path, init) => {
      if (path.endsWith('/checkpoint')) { calls.push('checkpoint'); return { ok: true, version: 1, next_cursor: 'before' } }
      const cursor = init?.query?.cursor
      calls.push(`feed:${cursor}`)
      if (cursor === 'expired') throw new UoaOrgRequestRejectedError('expired', 409, 'REVOCATION_CURSOR_EXPIRED')
      assert.equal(cursor, 'before')
      return { ok: true, version: 1, events: [duringWalk], next_cursor: 'after', has_more: false }
    },
    validate: async () => {
      calls.push('recheck')
      return upstreamUnavailable ? { status: 'unavailable' } : { status: 'allowed', assuranceId: 'a',
        expiresAt: new Date(Date.now() + 60_000), recheckBy: new Date(Date.now() + 30_000),
        policyGeneration: 2, method: 'independent' }
    },
  }
  await pullUoaRevocations(prisma, settings, deps)
  assert.deepEqual(calls, ['feed:expired', 'checkpoint'])
  await assert.rejects(pullUoaRevocations(prisma, settings, deps), /UOA_RECONCILIATION_UNAVAILABLE/)
  let state = await prisma.uoaRevocationFeedState.findUniqueOrThrow({ where: { clientDomain: domain } })
  assert.equal(state.cursor, 'expired')
  assert.equal(state.checkpointCursor, 'before')
  assert.equal(state.reconciliationCursor, null)
  upstreamUnavailable = false
  await pullUoaRevocations(prisma, settings, deps)
  state = await prisma.uoaRevocationFeedState.findUniqueOrThrow({ where: { clientDomain: domain } })
  assert.equal(state.cursor, 'before')
  assert.equal(state.reconciliationStarted, null)
  await pullUoaRevocations(prisma, settings, deps)
  assert.deepEqual(calls, ['feed:expired', 'checkpoint', 'recheck', 'recheck', 'feed:before'])
  state = await prisma.uoaRevocationFeedState.findUniqueOrThrow({ where: { clientDomain: domain } })
  assert.equal(state.cursor, 'after')
  assert.equal(await prisma.uoaRevocationReceipt.count({ where: { clientDomain: domain, eventId: duringWalk.id } }), 1)
})

databaseTest('foreign event rolls back the complete feed page and its cursor', async (t) => {
  const prisma = new PrismaClient()
  const domain = `foreign-feed-${randomUUID()}.example`
  const settings = { sourceDomain: domain, authBaseUrl: 'https://auth.example', clientSecret: 'unused',
    configUrl: 'https://nessie.example/config', kid: 'test', privateKeyPem: 'unused' }
  t.after(async () => {
    await prisma.uoaRevocationReceipt.deleteMany({ where: { clientDomain: domain } })
    await prisma.uoaRevocationFeedState.deleteMany({ where: { clientDomain: domain } })
    await prisma.$disconnect()
  })
  const event = { id: randomUUID(), schema_version: 1, revision: 1, occurred_at: new Date().toISOString(),
    scope: 'user', client_domain: domain, user_id: 'person' }
  await prisma.uoaRevocationFeedState.create({ data: { clientDomain: domain, cursor: 'original' } })
  await assert.rejects(pullUoaRevocations(prisma, settings, { request: async () => ({ ok: true, version: 1,
    events: [event, { ...event, id: randomUUID(), client_domain: 'foreign.example' }],
    next_cursor: 'incorrect', has_more: false }) }), { name: 'UoaRevocationConflictError' })
  const state = await prisma.uoaRevocationFeedState.findUniqueOrThrow({ where: { clientDomain: domain } })
  assert.equal(state.cursor, 'original')
  assert.equal(await prisma.uoaRevocationReceipt.count({ where: { clientDomain: domain } }), 0)
})
