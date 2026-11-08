import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { t3BrokerFixture } from './t3-broker.fixture.js'
import { parseT3CatalogPage, parseT3Publication } from '../src/t3-session/source-index/publication-contract.js'
import { completeT3CatalogPublicationInTransaction, writeT3CatalogPageInTransaction,
  type T3CatalogPublicationRecord } from '../src/t3-session/source-index/publication-store.js'
import { readT3CatalogPageInTransaction } from '../src/t3-session/source-index/publication-read.js'
import { advanceT3Capture } from '../src/t3-session/source-index/currentness.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

function publication(f: Awaited<ReturnType<typeof t3BrokerFixture>>, totalEntries: number,
  totalPages: number, scope: 'source' | 'selection' = 'source'): T3CatalogPublicationRecord {
  return { executorId: f.executorId, publicationGrantRef: 'synthetic-prospective-grant',
    provenance: 'prospective_unattested', ...parseT3Publication({ environmentId: f.environmentId,
      physicalRootKey: f.source.physicalRootKey, captureGeneration: 'generation:1', selectionKey: 'original:all',
      sourceHighWater: '10', snapshotDigest: 'synthetic-digest', scope, totalEntries, totalPages }) }
}

const entry = (threadId: string, rowOrdinal = 0) => ({ threadId, groupPath: ['original:archived'],
  groupOrdinal: 0, rowOrdinal, sourceState: 'archived' as const })

databaseTest('catalog page retry preserves original order and immutable completion on real rows', async t => {
  const f = await t3BrokerFixture(t)
  await f.prisma.executorT3SessionSource.updateMany({ where: { executorId: f.executorId },
    data: { legacyHydratedGeneration: 'generation:1' } })
  const header = publication(f, 1, 1)
  const page = parseT3CatalogPage({ pageOrdinal: 0, firstEntry: 0, entries: [entry(f.threadId)] })
  const write = () => f.prisma.$transaction(tx => writeT3CatalogPageInTransaction(tx, header, page))
  const [a, b] = await Promise.all([write(), write()])
  assert.deepEqual(a, b)
  await assert.rejects(f.prisma.$transaction(tx => writeT3CatalogPageInTransaction(tx, header,
    { ...page, entries: [{ ...entry(f.threadId), groupPath: ['different-original-group'] }] })),
  { code: 'T3_CATALOG_PAGE_CONFLICT' })
  const complete = await f.prisma.$transaction(tx => completeT3CatalogPublicationInTransaction(tx, header))
  assert.equal(complete.state, 'complete')
  assert.deepEqual(await f.prisma.$transaction(tx => completeT3CatalogPublicationInTransaction(tx, header)), complete)
  const read = await f.prisma.$transaction(tx => readT3CatalogPageInTransaction(tx,
    { ...f.source, selectionKey: header.selectionKey, limit: 500 }))
  assert.equal(read.provenance, 'prospective_unattested')
  assert.equal(read.state, 'current')
  assert.equal(read.entries[0]?.threadId, f.threadId)
  assert.deepEqual(read.entries[0]?.groupPath, ['original:archived'])
  assert.equal(read.next, null)
  await assert.rejects(f.prisma.executorT3CatalogPublication.update({ where: { id: complete.publicationId },
    data: { selectionKey: 'substituted' } }), /T3_CATALOG_PUBLICATION_IMMUTABLE/u)
  await f.prisma.$transaction(tx => advanceT3Capture(tx, { ...f.source,
    previousGeneration: 'generation:1', captureGeneration: 'generation:2' }))
  await assert.rejects(write(), { code: 'T3_CAPTURE_GENERATION_CONFLICT' })
  const retained = await f.prisma.$transaction(tx => readT3CatalogPageInTransaction(tx,
    { ...f.source, selectionKey: header.selectionKey, limit: 500 }))
  assert.equal(retained.state, 'stale')
  assert.equal(retained.entries[0]?.threadId, f.threadId)
})

databaseTest('missing pages, unseen identities, stale watermarks and selection-only completion never certify a source', async t => {
  const f = await t3BrokerFixture(t)
  const header = publication(f, 2, 2)
  const page = parseT3CatalogPage({ pageOrdinal: 1, firstEntry: 1, entries: [entry(f.threadId)] })
  await assert.rejects(f.prisma.$transaction(tx => writeT3CatalogPageInTransaction(tx, header, page)),
    { code: 'T3_CATALOG_PAGE_GAP' })
  await assert.rejects(f.prisma.$transaction(tx => completeT3CatalogPublicationInTransaction(tx, header)),
    { code: 'T3_CATALOG_INCOMPLETE' })
  const empty = { ...publication(f, 0, 0), selectionKey: 'original:empty-source' }
  await assert.rejects(f.prisma.$transaction(tx => completeT3CatalogPublicationInTransaction(tx, empty)),
    { code: 'T3_CATALOG_UNSEEN_SOURCES' })
  const selected = { ...empty, selectionKey: 'original:empty-selection', scope: 'selection' as const }
  assert.equal((await f.prisma.$transaction(tx => completeT3CatalogPublicationInTransaction(tx, selected))).state,
    'complete')
  const root = await f.prisma.executorT3SourceRoot.findUniqueOrThrow({ where: {
    executorId_physicalRootKey: { executorId: f.executorId, physicalRootKey: f.source.physicalRootKey },
  } })
  assert.equal(root.catalogCompleteGeneration, null)
  await assert.rejects(f.prisma.$transaction(tx => writeT3CatalogPageInTransaction(tx,
    { ...header, sourceHighWater: '11' }, { ...page, pageOrdinal: 0, firstEntry: 0 })),
  { code: 'T3_CATALOG_SOURCE_NOT_CAPTURED' })
})

databaseTest('failed first-page write rolls back capture advance and retained catalog invalidation', async t => {
  const f = await t3BrokerFixture(t)
  await f.prisma.executorT3SessionSource.updateMany({ where: { executorId: f.executorId },
    data: { legacyHydratedGeneration: 'generation:1' } })
  const header = publication(f, 1, 1)
  const page = parseT3CatalogPage({ pageOrdinal: 0, firstEntry: 0, entries: [entry(f.threadId)] })
  await f.prisma.$transaction(async tx => {
    await writeT3CatalogPageInTransaction(tx, header, page)
    await completeT3CatalogPublicationInTransaction(tx, header)
  })
  // This fixture exercises storage atomicity only. It does not manufacture the
  // real native publish consent required by recordT3CatalogPublication.
  await assert.rejects(f.prisma.$transaction(async tx => {
    await advanceT3Capture(tx, { ...f.source,
      previousGeneration: 'generation:1', captureGeneration: 'generation:2' })
    await writeT3CatalogPageInTransaction(tx, { ...header, captureGeneration: 'generation:2' }, page)
  }), { code: 'T3_CATALOG_SOURCE_NOT_CAPTURED' })
  const read = await f.prisma.$transaction(tx => readT3CatalogPageInTransaction(tx,
    { ...f.source, selectionKey: header.selectionKey, limit: 500 }))
  assert.equal(read.state, 'current')
  assert.equal(read.captureGeneration, 'generation:1')
  assert.equal(read.entries[0]?.threadId, f.threadId)
  const root = await f.prisma.executorT3SourceRoot.findUniqueOrThrow({ where: {
    executorId_physicalRootKey: { executorId: f.executorId, physicalRootKey: f.source.physicalRootKey },
  } })
  assert.equal(root.catalogCompleteGeneration, 'generation:1')
  assert.equal(root.legacyHydratedGeneration, 'generation:1')
  await assert.rejects(f.prisma.$transaction(tx => advanceT3Capture(tx, { ...f.source,
    previousGeneration: 'generation:2', captureGeneration: 'generation:3' })),
  { code: 'T3_CAPTURE_GENERATION_CONFLICT' })
})

databaseTest('more than 5000 ordered identities survive bounded pages, nested groups and tied metadata', async t => {
  const f = await t3BrokerFixture(t)
  const ids = [f.threadId, ...Array.from({ length: 5100 }, (_, index) => `opaque:${String(5100 - index).padStart(5, '0')}`)]
  for (let offset = 1; offset < ids.length; offset += 500) {
    const batch = ids.slice(offset, offset + 500).map(threadId => ({ threadId, sessionId: randomUUID() }))
    await f.prisma.executorHostSession.createMany({ data: batch.map(row => ({ executorId: f.executorId,
      sessionId: row.sessionId, ownerKey: 'synthetic-grant-only', title: 'Tied synthetic title', agent: 'codex',
      root: 'fixture', status: 'idle', reportedAt: f.now, requestedUntil: f.now,
    })) })
    await f.prisma.executorT3SessionSource.createMany({ data: batch.map(row => ({ ...f.source, ...row,
      sourceStorageKey: `storage:${row.threadId}`, sourceKind: 't3_v2', sourceSchemaVersion: 80,
      captureGeneration: 'generation:1', sourceHighWater: 10n, captureDigest: 'synthetic-digest',
      importState: 'history_ready', sourceState: 'archived', legacyHydratedGeneration: 'generation:1',
    })) })
  }
  await f.prisma.executorT3SessionSource.updateMany({ where: { executorId: f.executorId },
    data: { legacyHydratedGeneration: 'generation:1' } })
  const header = publication(f, ids.length, Math.ceil(ids.length / 500))
  for (let offset = 0; offset < ids.length; offset += 500) {
    const page = parseT3CatalogPage({ pageOrdinal: offset / 500, firstEntry: offset,
      entries: ids.slice(offset, offset + 500).map((threadId, index) => ({ ...entry(threadId, (offset + index) % 1000),
        groupOrdinal: Math.floor((offset + index) / 1000),
        groupPath: ['original:archive', `original:family/${Math.floor((offset + index) / 1000)}`],
      })) })
    await f.prisma.$transaction(tx => writeT3CatalogPageInTransaction(tx, header, page))
  }
  await f.prisma.$transaction(tx => completeT3CatalogPublicationInTransaction(tx, header))
  const actual: string[] = []
  let cursor: { publicationId: string; afterOrdinal: number } | undefined
  for (;;) {
    const page = await f.prisma.$transaction(tx => readT3CatalogPageInTransaction(tx,
      { ...f.source, selectionKey: header.selectionKey, limit: 173, ...cursor }))
    actual.push(...page.entries.map(row => row.threadId))
    if (!page.next) break
    cursor = page.next
  }
  assert.deepEqual(actual, ids, 'source order survives arbitrary client page sizes; UUID/time sort cannot satisfy this')
})
