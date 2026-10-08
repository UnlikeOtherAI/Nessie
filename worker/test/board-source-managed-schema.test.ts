import assert from 'node:assert/strict'
import test from 'node:test'
import { clearBoardSourceAdapters, registerBoardSourceAdapter,
  type BoardSourceAdapter, type ConnectionContext, type SyncCheckpoint } from '@nessie/board-sources'
import { sealSecret } from '@nessie/runtime'
import { managedFixture } from '../../packages/team-admin/test/linear-route-lifecycle-fixture.js'
import { executeBoardSourceSync } from '../src/control/board-source-sync.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
const keyRing = { activeVersion: 'test', keys: { test: 'synthetic-encryption-secret' } } as const

dbTest('an incremental poll refreshes workflow columns without issue changes and stops before provider access on revocation',
  async t => {
    const s = await managedFixture()
    t.after(async () => { clearBoardSourceAdapters(); await s.cleanup() })
    await s.mutate(s.config)
    await s.prisma.boardSourceConnection.update({ where: { id: s.connection.id }, data: { authMethod: 'api_key' } })
    await s.prisma.boardSourceConnectionCredential.create({ data: { connectionId: s.connection.id,
      accessTokenCiphertext: sealSecret(keyRing, 'synthetic-key', 'board-source.credential') } })
    const checkpoint = { phase: 'incremental', watermark: '2026-10-08T00:00:00Z', openIssuesBackfilled: true }
    await s.prisma.boardSource.update({ where: { id: s.source.id }, data: { checkpoint } })
    let reads = 0
    registerBoardSourceAdapter('linear', () => ({ provider: 'linear',
      auth: { apiKey: { form: { createUrl: 'https://example.test', createLabel: 'Create key', fields: [] },
        verify: async () => { throw new Error('Unused fixture authentication') } } },
      describeContainer: async () => {
        reads += 1
        return { states: [{ id: 'todo', name: 'Ready renamed', suggestedCategory: 'todo' },
          { id: 'release', name: 'New release', suggestedCategory: 'done' }], projects: [], fields: [], members: [] }
      }, fetchPage: async (
        _context: ConnectionContext, _container: Record<string, unknown>, current: SyncCheckpoint,
      ) => {
        reads += 1
        return { items: [], checkpoint: current, hasMore: false }
      },
    }) as unknown as BoardSourceAdapter)
    const deps = { prisma: s.prisma, encryptionSecret: keyRing, publicApiUrl: null,
      enqueueHealthAlert: async () => {}, publishBoardUpdated: async () => {} }
    assert.deepEqual(await executeBoardSourceSync(deps, { sourceId: s.source.id }),
      { applied: 0, outcome: 'completed' })
    assert.equal(reads, 2)
    assert.deepEqual((await s.prisma.boardColumn.findMany({ where: { boardId: s.board.id },
      orderBy: { position: 'asc' } })).map(column => [column.name, column.sourceStateRetired]),
    [['Ready renamed', false], ['New release', false], ['Canceled', true]])
    const refreshed = await s.prisma.boardSource.findUniqueOrThrow({ where: { id: s.source.id } })
    assert.deepEqual(refreshed.checkpoint, checkpoint)
    await s.prisma.organizationMember.update({ where: { organizationId_userId: {
      organizationId: s.org.id, userId: s.user.id } }, data: { deactivatedAt: new Date() } })
    assert.deepEqual(await executeBoardSourceSync(deps, { sourceId: s.source.id }),
      { applied: 0, outcome: 'failed' })
    assert.equal(reads, 2, 'revocation denies credential refresh, schema discovery and polling before network access')
  })
