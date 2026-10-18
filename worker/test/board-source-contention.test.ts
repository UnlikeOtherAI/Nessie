import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { type BoardSourceAdapter, registerBoardSourceAdapter, clearBoardSourceAdapters } from '@nessie/board-sources'
import { LinearSourceContentionError } from '@nessie/team-admin'
import { fixture, secret } from '../../packages/team-admin/test/linear-managed-move-fixture.js'
import { executeBoardSourceSync } from '../src/control/board-source-sync.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('exhausted canonical contention keeps source health and cursor while scheduling a short retry', async t => {
  const s = await fixture()
  t.after(s.cleanup)
  clearBoardSourceAdapters()
  t.after(clearBoardSourceAdapters)
  registerBoardSourceAdapter('linear', () => ({ ...s.adapter,
    auth: { apiKey: { form: { createUrl: 'https://linear.app/settings', createLabel: 'Key', fields: [] },
      verify: async () => { throw new Error('Synthetic credential verification is unused') } } },
    fetchPage: async () => { throw new LinearSourceContentionError() },
  } as BoardSourceAdapter))
  await s.prisma.boardSource.update({ where: { id: s.source.id }, data: {
    consecutiveFailures: 3, lastErrorCode: 'prior-recoverable', claimedAt: new Date(),
  } })
  const before = await s.prisma.boardSource.findUniqueOrThrow({ where: { id: s.source.id } })
  let alerts = 0
  const result = await executeBoardSourceSync({ prisma: s.prisma, encryptionSecret: secret,
    humanAuthority: s.humanAuthority,
    publicApiUrl: null, enqueueHealthAlert: async () => { alerts += 1 }, publishBoardUpdated: async () => {},
  }, { sourceId: s.source.id, authorityEpochId: s.authorityEpochId })
  assert.equal(result.outcome, 'failed', 'this sweep truthfully did not finish')
  const after = await s.prisma.boardSource.findUniqueOrThrow({ where: { id: s.source.id } })
  assert.equal(after.healthState, before.healthState)
  assert.equal(after.consecutiveFailures, before.consecutiveFailures)
  assert.equal(after.lastErrorCode, before.lastErrorCode)
  assert.deepEqual(after.checkpoint, before.checkpoint)
  assert.equal(after.claimedAt, null)
  assert.ok(after.nextRunAt!.getTime() > Date.now())
  assert.ok(after.nextRunAt!.getTime() <= Date.now() + 5_000)
  assert.equal(alerts, 0)
  assert.deepEqual(s.effects, [])
})


dbTest('real unchanged-schema lock exhaustion preserves source health and retries without provider mutation', async t => {
  const s = await fixture()
  t.after(s.cleanup)
  clearBoardSourceAdapters()
  t.after(clearBoardSourceAdapters)
  let release!: () => void
  const resume = new Promise<void>(resolve => { release = resolve })
  t.after(() => release())
  let holder: Promise<void> | undefined
  let schemaReached = false
  registerBoardSourceAdapter('linear', () => ({ ...s.adapter,
    auth: { apiKey: { form: { createUrl: 'https://linear.app/settings', createLabel: 'Key', fields: [] },
      verify: async () => { throw new Error('Synthetic credential verification is unused') } } },
    describeContainer: async () => {
      let entered!: () => void
      const held = new Promise<void>(resolve => { entered = resolve })
      holder = s.prisma.$transaction(async tx => {
        await tx.$queryRaw`SELECT id FROM board_sources WHERE id = ${s.source.id}::uuid FOR NO KEY UPDATE`
        entered()
        await resume
      }, { timeout: 35_000 })
      await held
      schemaReached = true
      return s.adapter.describeContainer()
    },
    fetchPage: async () => { throw new Error('Exhausted schema refresh must not fetch a page') },
  } as BoardSourceAdapter))
  await s.prisma.boardSource.update({ where: { id: s.source.id }, data: {
    consecutiveFailures: 3, lastErrorCode: 'prior-recoverable', claimedAt: new Date(),
  } })
  const before = await s.prisma.boardSource.findUniqueOrThrow({ where: { id: s.source.id } })
  let shortRetry = false
  const observed = s.prisma.$extends({ query: { async $queryRaw({ args, query }) {
    const sql = JSON.stringify(args)
    if (schemaReached && sql.includes('health_state') && sql.includes('FOR UPDATE')) {
      release()
      await holder
    }
    return query(args)
  }, boardSource: { async update({ args, query }) {
    if (schemaReached && args.data.claimedAt === null && args.data.nextRunAt) {
      shortRetry = args.data.consecutiveFailures === undefined && args.data.lastErrorCode === undefined
      release() // The actual deadline has expired; let the health handler persist its retry.
      await holder
    }
    return query(args)
  } } } }) as unknown as PrismaClient
  let alerts = 0
  const startedAt = Date.now()
  try {
    const result = await executeBoardSourceSync({ prisma: observed, encryptionSecret: secret,
      humanAuthority: s.humanAuthority,
      publicApiUrl: null, enqueueHealthAlert: async () => { alerts += 1 }, publishBoardUpdated: async () => {},
    }, { sourceId: s.source.id, authorityEpochId: s.authorityEpochId })
    assert.equal(result.outcome, 'failed')
    assert.equal(shortRetry, true, 'real poll contention reaches the typed, non-health failure handler')
    assert.ok(Date.now() - startedAt >= 20_000, 'ordinary provider latency fits the retry window')
    assert.ok(Date.now() - startedAt < 30_000, 'exhaustion is bounded before Prisma transaction timeout')
    const after = await s.prisma.boardSource.findUniqueOrThrow({ where: { id: s.source.id } })
    assert.equal(after.healthState, before.healthState)
    assert.equal(after.consecutiveFailures, before.consecutiveFailures)
    assert.equal(after.lastErrorCode, before.lastErrorCode)
    assert.deepEqual(after.checkpoint, before.checkpoint)
    assert.equal(after.claimedAt, null)
    assert.ok(after.nextRunAt!.getTime() > Date.now())
    assert.ok(after.nextRunAt!.getTime() <= Date.now() + 5_000)
    assert.equal(alerts, 0)
    assert.deepEqual(s.effects, [])
  } finally { release(); await holder }
})
