import assert from 'node:assert/strict'
import test from 'node:test'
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
    publicApiUrl: null, enqueueHealthAlert: async () => { alerts += 1 }, publishBoardUpdated: async () => {},
  }, { sourceId: s.source.id })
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
