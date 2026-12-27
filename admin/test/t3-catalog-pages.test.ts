import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { QueryClient } from '@tanstack/react-query'
import { decodeExecutorT3LaneReply, encodeExecutorT3LaneReply, T3_SOURCE_COMMIT } from '@nessie/schemas/t3-session'
import { T3CatalogPageSchema, decodeT3CatalogReply, type T3CatalogPage } from '@nessie/schemas/t3-session/catalog'
import { buildThreadListV2Items, buildArchivedThreadGroups, Shell, SourceContracts as C }
  from '@nessie/t3-session-source/client'
import { joinT3CatalogPages, nextT3CatalogCursor } from '../src/lib/t3-catalog-pages'
import { sessionCatalogPath } from '../src/lib/session-catalog'

// Original-codec fixtures only. These cannot prove native/source/UOA admission.
const now = '2026-11-08T12:00:00.000Z'
const executorId = 'c27efe19-cb5e-45a1-8c0c-cf6dd4ed7fa1'
const environmentId = C.EnvironmentId.make('prostředí/原文')
const raw = (id: string, override: Record<string, unknown> = {}) => ({
  id, projectId: 'project-a', title: 'Same title', providerInstanceId: 'codex',
  modelSelection: { instanceId: 'codex', model: 'fixture-model' }, runtimeMode: 'full-access',
  interactionMode: 'default', branch: null, worktreePath: null, activeProviderThreadId: null,
  lineage: { rootThreadId: id, parentThreadId: null, relationshipToParent: null },
  forkedFrom: null, createdBy: 'user', creationSource: 'mobile', latestRunId: null, activeRunId: null,
  status: 'idle', pendingRuntimeRequest: null, latestVisibleMessage: null, latestUserMessageAt: null,
  hasActionableProposedPlan: false, itemCount: 0, visibleItemCount: 0,
  createdAt: now, updatedAt: now, archivedAt: null, settledOverride: 'settled', settledAt: now,
  deletedAt: null, ...override,
})
const page = (ids: string[], overrides: Record<string, unknown>[] = []): T3CatalogPage => {
  const reply = decodeExecutorT3LaneReply({ transportVersion: 1, protocolVersion: 2, sourceRevision: T3_SOURCE_COMMIT,
    executorId, environmentId, connectionEpoch: '1', runtimeGeneration: 'held-generation', correlationId: 'fixture',
    relayOrdinal: 0, kind: 'result', method: 'orchestration.getOlderSettledThreads',
    result: { snapshotSequence: 42, threads: ids.map((id, index) => raw(id, overrides[index])), counts: [] } })
  return T3CatalogPageSchema.parse({ state: 'available', executorId, environmentId,
    publicationId: executorId, captureGeneration: 'capture', selectionKey: 'selection',
    fence: 'a'.repeat(64), snapshotSequence: 42, reply: encodeExecutorT3LaneReply(reply),
    identities: ids.map(threadId => ({ threadId, sessionId: randomUUID() })), nextCursor: null })
}

test('a repeated or cyclic continuation preserves the final valid rows and bounds refresh reads', async () => {
  const a = 'exact/cursor+原文'
  const b = 'exact/cursor+原文/2'
  const client = new QueryClient()
  try {
    // The initial chain ends in a longer cycle. A refresh of the same query
    // loops sooner, so only its two valid pages should be read this time.
    for (const expected of [[undefined, a, b], [undefined, a]]) {
      const calls: (string | undefined)[] = []
      const result = await client.fetchInfiniteQuery({
        queryKey: ['t3-catalog-test', environmentId],
        initialPageParam: undefined as string | undefined,
        pages: 8,
        queryFn: async ({ pageParam }) => {
          calls.push(pageParam)
          return { ...page(['thread-' + calls.length]), nextCursor: expected[calls.length] ?? a }
        },
        getNextPageParam: (last, _pages, _lastParam, requested) => nextT3CatalogCursor('active', last, requested),
      })
      assert.deepEqual(calls, expected)
      assert.deepEqual(result.pageParams, expected)
      const joined = joinT3CatalogPages(result.pages)
      assert.ok(joined.state === 'available')
      assert.deepEqual(joined.threads.map(thread => thread.id), expected.map((_, index) => 'thread-' + (index + 1)))
    }
  } finally { client.clear() }
})

test('only an active, available T3 page can offer a usable continuation', () => {
  const current = page(['root'])
  for (const nextCursor of [null, '', 'x'.repeat(4097)]) {
    assert.equal(nextT3CatalogCursor('active', { ...current, nextCursor }, [undefined]), undefined)
  }
  for (const view of ['archive', 'family'] as const) {
    assert.equal(nextT3CatalogCursor(view, { ...current, nextCursor: 'older' }, [undefined]), undefined)
  }
  assert.equal(nextT3CatalogCursor('active', { state: 'denied' }, [undefined]), undefined)
})

test('more than 5000 original rows and timestamp ties remain independently reachable', () => {
  const ids = Array.from({ length: 5101 }, (_, index) => `original/${String(index).padStart(6, '0')}`)
  const pages = Array.from({ length: Math.ceil(ids.length / 50) },
    (_, index) => page(ids.slice(index * 50, index * 50 + 50)))
  const joined = joinT3CatalogPages(pages)
  assert.equal(joined.state, 'available')
  if (joined.state !== 'available') return
  assert.equal(joined.threads.length, 5101)
  assert.equal(new Set(joined.identities.values()).size, 5101)
  const original = buildThreadListV2Items({ environmentId, searchQuery: '', now,
    threads: joined.threads.map(row => Shell.scopeThreadShell(environmentId, row)), settledShelfExpanded: true })
  assert.equal(original.items.length, 5101)
  assert.deepEqual(new Set(original.items.map(item => item.thread.id)), new Set(ids))
  assert.equal(sessionCatalogPath({ source: 't3', executorId, sessionId: executorId }),
    `/dev/${executorId}/${executorId}?source=t3`)
})

test('publication, runtime/source fence and sequence replacement withdraw previously loaded rows', () => {
  const first = page(['a'])
  for (const change of [{ captureGeneration: 'new' }, { publicationId: '00000000-0000-4000-8000-000000000001' },
    { selectionKey: 'other' }, { fence: 'b'.repeat(64) }, { snapshotSequence: 43 }]) {
    assert.deepEqual(joinT3CatalogPages([first, { ...page(['b']), ...change }]), { state: 'stale' })
  }
  for (const state of ['denied', 'offline', 'unavailable', 'stale'] as const) {
    assert.deepEqual(joinT3CatalogPages([first, { state }]), { state })
  }
  assert.deepEqual(joinT3CatalogPages([{ ...first, identities: [] }]), { state: 'stale' })
})

test('original selectors keep child rows out of the home while the exact family retains them', () => {
  const joined = joinT3CatalogPages([page(['root', 'child'], [{ settledOverride: null, settledAt: null },
    { lineage: { rootThreadId: 'root', parentThreadId: 'root', relationshipToParent: 'subagent' } }])])
  assert.equal(joined.state, 'available')
  if (joined.state !== 'available') return
  const layout = buildThreadListV2Items({ environmentId, searchQuery: '', now,
    threads: joined.threads.map(row => Shell.scopeThreadShell(environmentId, row)) })
  assert.deepEqual(layout.items.map(item => item.thread.id), ['root'])
  assert.deepEqual(joined.threads.map(row => row.id), ['root', 'child'])
  // Empty archive uses the actual original selector, never a native fallback.
  assert.deepEqual(buildArchivedThreadGroups({ snapshots: [], environmentLabels: {}, environmentId,
    searchQuery: '', sortOrder: 'newest' }), [])
})

test('archive grouping and equal-time ties come from the original selector', () => {
  const original = page(['z', 'a'], [{ archivedAt: now }, { archivedAt: now }])
  const decoded = decodeT3CatalogReply(original.reply)
  assert.ok(decoded.kind === 'result')
  if (decoded.kind !== 'result') return
  const project = { id: C.ProjectId.make('project-a'), title: 'Project', workspaceRoot: '/fixture',
    defaultModelSelection: null, scripts: [], createdAt: now, updatedAt: now }
  const archive = decodeT3CatalogReply(encodeExecutorT3LaneReply({ ...decoded,
    method: 'orchestration.getArchivedShellSnapshot', result: { schemaVersion: 2, snapshotSequence: 42,
      projects: [project], threads: decoded.result.threads } }))
  assert.ok(archive.kind === 'result' && archive.method === 'orchestration.getArchivedShellSnapshot')
  if (archive.kind !== 'result' || archive.method !== 'orchestration.getArchivedShellSnapshot') return
  const groups = buildArchivedThreadGroups({ snapshots: [{ environmentId, snapshot: archive.result }],
    environmentLabels: {}, environmentId, searchQuery: '', sortOrder: 'newest' })
  assert.deepEqual(groups.map(group => group.threads.map(thread => thread.id)), [['a', 'z']])
})

test('retained catalog rows carry authorized live group metadata on their exact original id', () => {
  const catalog = page(['a', 'b'])
  const group = { id: 'docs', name: 'Docs' }
  const parsed = T3CatalogPageSchema.parse({ ...catalog, identities: catalog.identities.map(row => ({
    ...row, ...(row.threadId === 'a' ? { organize: { pinned: true, group } } : {}),
  })) })
  const joined = joinT3CatalogPages([parsed])
  assert.equal(joined.state, 'available')
  if (joined.state !== 'available') return
  assert.deepEqual(joined.organize.get('a'), { pinned: true, group })
  assert.equal(joined.organize.has('b'), false)
})
