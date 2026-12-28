import assert from 'node:assert/strict'
import test from 'node:test'
import { T3_SOURCE_COMMIT } from '../t3-session/index.js'
import { T3_CATALOG_TOOL_OPERATIONS, T3_CATALOG_TOOL_MAX_BYTES,
  projectT3CatalogToolResult } from '../t3-session/catalog.js'

const executorId = '11111111-1111-4111-8111-111111111111'
const query = { executorId, environmentId: 'prostředí/原文', view: 'active' as const, cursor: 'exact-cursor' }
const older = T3_CATALOG_TOOL_OPERATIONS[1]!
const now = '2026-11-08T12:00:00.000Z'
const thread = (id: string) => ({ id, projectId: 'project-a', title: 'Same title', providerInstanceId: 'codex',
  modelSelection: { instanceId: 'codex', model: 'fixture-model' }, runtimeMode: 'full-access', interactionMode: 'default',
  branch: null, worktreePath: null, activeProviderThreadId: null,
  lineage: { rootThreadId: id, parentThreadId: null, relationshipToParent: null },
  forkedFrom: null, createdBy: 'user', creationSource: 'mobile', latestRunId: null, activeRunId: null,
  status: 'idle', pendingRuntimeRequest: null, pendingBackgroundTasks: [], providerInstanceHistory: [],
  latestVisibleMessage: null, latestUserMessageAt: null,
  hasActionableProposedPlan: false, itemCount: 0, visibleItemCount: 0,
  createdAt: now, updatedAt: now, archivedAt: null, settledOverride: 'settled', settledAt: now, deletedAt: null })
const page = () => ({ state: 'available', executorId, environmentId: query.environmentId,
  publicationId: executorId, captureGeneration: 'capture', selectionKey: 'selection', fence: 'a'.repeat(64),
  snapshotSequence: 42, identities: [{ threadId: '原文/z', sessionId: executorId },
    { threadId: '原文/a', sessionId: '22222222-2222-4222-8222-222222222222' }], nextCursor: 'next-exact-cursor',
  reply: { transportVersion: 1, protocolVersion: 2, sourceRevision: T3_SOURCE_COMMIT,
    executorId, environmentId: query.environmentId, connectionEpoch: '1', runtimeGeneration: 'held-generation',
    correlationId: 'fixture', relayOrdinal: 0, kind: 'result', method: 'orchestration.getOlderSettledThreads',
    result: { snapshotSequence: 42, threads: [thread('原文/z'), thread('原文/a')], counts: [] } } })

test('catalog names pin original methods, scopes and strict query shapes without an authority input', () => {
  assert.equal(T3_CATALOG_TOOL_OPERATIONS.length, 4)
  for (const operation of T3_CATALOG_TOOL_OPERATIONS) {
    assert.equal(operation.scope, 'coding_sessions_read')
    assert.equal(operation.receipt, 'none')
    const input = operation.method === 'orchestration.getOlderSettledThreads' ? query
      : { executorId, environmentId: query.environmentId,
        ...(operation.method === 'orchestration.getThreadFamily' ? { threadId: '原文/2' } : {}) }
    assert.equal(operation.inputSchema.safeParse(input).success, true)
    for (const key of ['actor', 'grant', 'token', 'approval', 'connectionEpoch', 'runtimeGeneration']) {
      assert.equal(operation.inputSchema.safeParse({ ...input, [key]: 'injected' }).success, false)
    }
  }
  assert.equal(T3_CATALOG_TOOL_OPERATIONS[0]!.inputSchema.safeParse(query).success, false)
  assert.equal(older.inputSchema.safeParse({ ...query, cursor: undefined }).success, false)
  assert.equal(older.inputSchema.safeParse({ ...query, view: 'archive' }).success, false)
})

test('catalog projection preserves original encoded rows, mappings, cursor and exact fences', () => {
  const raw = page()
  assert.deepEqual(projectT3CatalogToolResult(older.name, query, raw), raw)
  for (const state of ['denied', 'offline', 'stale', 'unavailable'] as const) {
    assert.deepEqual(projectT3CatalogToolResult(older.name, query, { state }), { state })
  }
  for (const replacement of [{ environmentId: 'different' }, { identities: [] }, { snapshotSequence: 43 },
    { nonce: 'private' }, { reply: { ...raw.reply, environmentId: 'different' } }]) {
    assert.deepEqual(projectT3CatalogToolResult(older.name, query, { ...raw, ...replacement }),
      { state: 'unavailable', reason: 'invalid_result' })
  }
  assert.deepEqual(projectT3CatalogToolResult(T3_CATALOG_TOOL_OPERATIONS[0]!.name,
    { executorId, environmentId: query.environmentId, view: 'active' }, raw),
  { state: 'unavailable', reason: 'invalid_result' })
})

test('oversized UTF-8 encoded snapshots refuse without deleting rows or inventing a continuation', () => {
  const raw = page()
  raw.reply.result.threads[0]!.title = '原'.repeat(60_000)
  assert.deepEqual(projectT3CatalogToolResult(older.name, query, raw),
    { state: 'unavailable', reason: 'tool_result_too_large', limitBytes: T3_CATALOG_TOOL_MAX_BYTES })
  assert.equal(raw.reply.result.threads[0]!.title.length, 60_000)
  assert.equal(raw.nextCursor, 'next-exact-cursor')
})

test('archive and family tool pages keep their continuation alongside original rows', () => {
  for (const operation of T3_CATALOG_TOOL_OPERATIONS.slice(2)) {
    const raw = page()
    const archive = operation.method === 'orchestration.getArchivedShellSnapshot'
    const input = { executorId, environmentId: query.environmentId, cursor: 'next-page',
      ...(archive ? { view: 'archive' as const } : { view: 'family' as const, threadId: raw.identities[0]!.threadId }) }
    const result = { ...raw, reply: { ...raw.reply, method: operation.method,
      result: { snapshotSequence: 42, threads: raw.reply.result.threads,
        ...(archive ? { schemaVersion: 2, projects: [] } : {}) } } }
    assert.deepEqual(projectT3CatalogToolResult(operation.name, input, result), result)
  }
})
