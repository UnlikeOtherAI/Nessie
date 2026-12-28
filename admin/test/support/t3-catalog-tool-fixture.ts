import { T3_SOURCE_COMMIT, decodeExecutorT3LaneReply, encodeExecutorT3LaneReply } from '@nessie/schemas/t3-session'
import { T3_CATALOG_TOOL_OPERATIONS, T3CatalogPageSchema,
  type T3CatalogQuery, type T3CatalogToolOperation } from '@nessie/schemas/t3-session/catalog'

export const catalogTarget = { executorId: '11111111-0000-4000-8000-000000000001', environmentId: 'prostředí/原文' }
export const catalogToolInput = (operation: T3CatalogToolOperation): T3CatalogQuery => operation.inputSchema.parse({
  ...catalogTarget, ...('cursor' in operation.inputSchema.shape ? { cursor: 'exact/cursor+原文' } : {}),
  ...('threadId' in operation.inputSchema.shape ? { threadId: '原文/z' } : {}),
})
const now = '2026-11-08T12:00:00.000Z'
const thread = (id: string, title: string) => ({
  id, projectId: 'project-a', title, providerInstanceId: 'codex',
  modelSelection: { instanceId: 'codex', model: 'fixture-model' }, runtimeMode: 'full-access', interactionMode: 'default',
  branch: null, worktreePath: null, activeProviderThreadId: null,
  lineage: { rootThreadId: '原文/z', parentThreadId: id === '原文/z' ? null : '原文/z',
    relationshipToParent: id === '原文/z' ? null : 'subagent' },
  forkedFrom: null, createdBy: 'user', creationSource: 'mobile', latestRunId: null, activeRunId: null,
  status: 'idle', pendingRuntimeRequest: null, latestVisibleMessage: null, latestUserMessageAt: null,
  hasActionableProposedPlan: false, itemCount: 0, visibleItemCount: 0,
  createdAt: now, updatedAt: now, archivedAt: null, settledOverride: 'settled', settledAt: now, deletedAt: null,
})

/** Original-codec synthetic evidence; never a source grant, signed runtime or human authority. */
export const catalogToolPage = (input: T3CatalogQuery, title = 'Unsorted original title') => {
  const operation = T3_CATALOG_TOOL_OPERATIONS.find(item => item.inputSchema.safeParse(input).success)!
  const threads = [thread('原文/z', title), thread('原文/a', 'Same time, child')]
  const projects = [{ id: 'project-a', title: 'Project', workspaceRoot: '/fixture',
    defaultModelSelection: null, scripts: [], createdAt: now, updatedAt: now }]
  const common = { transportVersion: 1, protocolVersion: 2, sourceRevision: T3_SOURCE_COMMIT,
    executorId: input.executorId, environmentId: input.environmentId, connectionEpoch: '1', runtimeGeneration: 'held-generation',
    correlationId: 'catalog-fixture', relayOrdinal: 0 }
  const body = { schemaVersion: 2, snapshotSequence: 42, threads, archivedThreads: [], projects }
  const reply = operation.method === 'orchestration.shellSnapshot'
    ? { ...common, kind: 'http-result', endpoint: 'shellSnapshot', status: 200, headers: {}, body }
    : { ...common, kind: 'result', method: operation.method, result: input.view === 'archive'
      ? { schemaVersion: 2, snapshotSequence: 42, threads: threads.map(row => ({ ...row, archivedAt: now })), projects }
      : { snapshotSequence: 42, threads, ...(input.view === 'active' && input.cursor ? { counts: [] } : {}) } }
  return T3CatalogPageSchema.parse({ state: 'available', ...catalogTarget,
    executorId: input.executorId, environmentId: input.environmentId,
    publicationId: catalogTarget.executorId, captureGeneration: 'capture', selectionKey: 'whole-source',
    fence: 'a'.repeat(64), snapshotSequence: 42, reply: encodeExecutorT3LaneReply(decodeExecutorT3LaneReply(reply)),
    identities: [{ threadId: '原文/z', sessionId: catalogTarget.executorId },
      { threadId: '原文/a', sessionId: '22222222-0000-4000-8000-000000000001' }],
    nextCursor: input.view === 'active' ? 'exact/cursor+原文' : null })
}
