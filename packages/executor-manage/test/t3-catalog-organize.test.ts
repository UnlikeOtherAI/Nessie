import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { T3_SOURCE_COMMIT, encodeExecutorT3LaneReply } from '@nessie/schemas/t3-session'
import { decodeT3CatalogReply, t3CatalogThreads, T3CatalogPageSchema, type T3CatalogPage } from '@nessie/schemas/t3-session/catalog'
import { t3CatalogOrganizeState } from '../src/t3-session/catalog.js'

test('catalog/t3 returns retained lifecycle state and joins groups only from the owner list', () => {
  const executorId = randomUUID()
  const environmentId = randomUUID()
  const threadId = 'thread:retained'
  const at = '2026-12-18T00:00:00.000Z'
  const snoozedUntil = '2026-12-19T00:00:00.000Z'
  const row = { id: threadId, projectId: 'project-a', title: 'Checkout', providerInstanceId: 'codex',
    modelSelection: { instanceId: 'codex', model: 'fixture' }, runtimeMode: 'full-access', interactionMode: 'default',
    branch: null, worktreePath: null, activeProviderThreadId: null,
    lineage: { rootThreadId: threadId, parentThreadId: null, relationshipToParent: null }, forkedFrom: null,
    createdBy: 'user', creationSource: 'web', activeRunId: null, latestRunId: null, status: 'idle',
    pendingRuntimeRequest: null, latestVisibleMessage: null, latestUserMessageAt: null,
    hasActionableProposedPlan: false,
    itemCount: 0, visibleItemCount: 0, createdAt: at, updatedAt: at, settledAt: at, archivedAt: at, pinnedAt: at,
    settledOverride: 'settled', snoozedUntil, deletedAt: null }
  const reply = decodeT3CatalogReply({ transportVersion: 1, protocolVersion: 2, sourceRevision: T3_SOURCE_COMMIT,
    executorId, environmentId, connectionEpoch: '1', runtimeGeneration: 'fixture', correlationId: 'fixture',
    relayOrdinal: 0, kind: 'result', method: 'orchestration.getOlderSettledThreads',
    result: { snapshotSequence: 42, threads: [row], counts: [] } })
  const group = { id: 'checkout', name: 'Checkout', color: 'blue' as const }
  const snapshot = { environmentId, more: false, rows: [{ id: threadId, title: row.title, running: false,
    updatedAt: at, group }] }
  const envelope = (live?: typeof snapshot): T3CatalogPage => T3CatalogPageSchema.parse({
    state: 'available', executorId, environmentId, publicationId: randomUUID(), captureGeneration: 'capture',
    selectionKey: 'selection', fence: 'a'.repeat(64), snapshotSequence: 42, nextCursor: null,
    reply: encodeExecutorT3LaneReply(reply), identities: [{ threadId, sessionId: randomUUID(),
      organize: t3CatalogOrganizeState(t3CatalogThreads(reply), environmentId, live, Date.parse(at)).get(threadId) }],
  })
  const lifecycle = { archived: true, archivedAt: at, settled: true, settledAt: at, pinned: true, pinnedAt: at,
    snoozed: true, snoozedUntil }
  assert.deepEqual(envelope(snapshot).identities[0]?.organize, { ...lifecycle, group })
  assert.deepEqual(envelope().identities[0]?.organize, { ...lifecycle, group: undefined })
  assert.deepEqual(envelope({ ...snapshot, environmentId: randomUUID() }).identities[0]?.organize,
    { ...lifecycle, group: undefined })
})
