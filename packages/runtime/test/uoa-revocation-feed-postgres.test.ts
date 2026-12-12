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
    await prisma.operationReceipt.deleteMany({ where: { scopeKind: 'uoa_revocation_receipt', scopeId: domain } })
    await prisma.systemCursor.deleteMany({ where: { namespace: 'uoa_revocation_feed', scopeKey: domain } })
    await prisma.uoaAssuranceCredential.deleteMany({ where: { clientDomain: domain } })
    await prisma.$disconnect()
  })
  await prisma.systemCursor.create({ data: { namespace: 'uoa_revocation_feed', scopeKey: domain, cursorText: 'expired' } })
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
  const feedKey = { namespace_scopeKey: { namespace: 'uoa_revocation_feed', scopeKey: domain } }
  let state = await prisma.systemCursor.findUniqueOrThrow({ where: feedKey })
  let meta = (state.metadata ?? {}) as { checkpointCursor?: string | null; reconciliationCursor?: string | null; reconciliationStarted?: string | null }
  assert.equal(state.cursorText, 'expired')
  assert.equal(meta.checkpointCursor, 'before')
  assert.equal(meta.reconciliationCursor, null)
  upstreamUnavailable = false
  await pullUoaRevocations(prisma, settings, deps)
  state = await prisma.systemCursor.findUniqueOrThrow({ where: feedKey })
  meta = (state.metadata ?? {}) as { checkpointCursor?: string | null; reconciliationCursor?: string | null; reconciliationStarted?: string | null }
  assert.equal(state.cursorText, 'before')
  assert.equal(meta.reconciliationStarted, null)
  await pullUoaRevocations(prisma, settings, deps)
  assert.deepEqual(calls, ['feed:expired', 'checkpoint', 'recheck', 'recheck', 'feed:before'])
  state = await prisma.systemCursor.findUniqueOrThrow({ where: feedKey })
  assert.equal(state.cursorText, 'after')
  assert.equal(await prisma.operationReceipt.count({
    where: { scopeKind: 'uoa_revocation_receipt', scopeId: domain, operationKey: duringWalk.id },
  }), 1)
})

databaseTest('foreign event rolls back the complete feed page and its cursor', async (t) => {
  const prisma = new PrismaClient()
  const domain = `foreign-feed-${randomUUID()}.example`
  const settings = { sourceDomain: domain, authBaseUrl: 'https://auth.example', clientSecret: 'unused',
    configUrl: 'https://nessie.example/config', kid: 'test', privateKeyPem: 'unused' }
  t.after(async () => {
    await prisma.operationReceipt.deleteMany({ where: { scopeKind: 'uoa_revocation_receipt', scopeId: domain } })
    await prisma.systemCursor.deleteMany({ where: { namespace: 'uoa_revocation_feed', scopeKey: domain } })
    await prisma.$disconnect()
  })
  const event = { id: randomUUID(), schema_version: 1, revision: 1, occurred_at: new Date().toISOString(),
    scope: 'user', client_domain: domain, user_id: 'person' }
  await prisma.systemCursor.create({ data: { namespace: 'uoa_revocation_feed', scopeKey: domain, cursorText: 'original' } })
  await assert.rejects(pullUoaRevocations(prisma, settings, { request: async () => ({ ok: true, version: 1,
    events: [event, { ...event, id: randomUUID(), client_domain: 'foreign.example' }],
    next_cursor: 'incorrect', has_more: false }) }), { name: 'UoaRevocationConflictError' })
  const state = await prisma.systemCursor.findUniqueOrThrow({ where: { namespace_scopeKey: { namespace: 'uoa_revocation_feed', scopeKey: domain } } })
  assert.equal(state.cursorText, 'original')
  assert.equal(await prisma.operationReceipt.count({ where: { scopeKind: 'uoa_revocation_receipt', scopeId: domain } }), 0)
})
