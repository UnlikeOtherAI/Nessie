import * as Schema from 'effect/Schema'
import { SourceContracts as C } from '@nessie/t3-session-source/client'

export const threadId = 'mcp:vlákno/一%2F'
export const now = '2026-11-08T12:00:00.000Z'
const command = (source: string, output: string) => ({
  id: 'same-item-id', threadId: source, runId: null, nodeId: null,
  providerThreadId: null, providerTurnId: null, nativeItemRef: null, parentItemId: null,
  ordinal: 1, status: 'completed', title: null, startedAt: now, completedAt: now, updatedAt: now,
  type: 'command_execution', input: 'synthetic-command', output, exitCode: 0,
})
const local = command(threadId, 'Recent output')
const inherited = command('parent:一/%2F', 'Earlier inherited output')
export const older = Schema.decodeUnknownSync(Schema.toCodecJson(C.OrchestrationV2ProjectedTurnItem))({
  position: 0, visibility: 'inherited', sourceThreadId: inherited.threadId, sourceItemId: inherited.id, item: inherited,
})
export const fullItem = Schema.decodeUnknownSync(Schema.toCodecJson(C.OrchestrationV2TurnItem))(local)
const deferred = { ...local, output: '', outputOmitted: true }
export const projection = Schema.decodeUnknownSync(Schema.toCodecJson(C.OrchestrationV2ThreadProjection))({
  thread: { id: threadId, projectId: 'project-fixture', title: 'Original T3 detail fixture',
    providerInstanceId: 'codex', modelSelection: { instanceId: 'codex', model: 'fixture-model' },
    runtimeMode: 'full-access', interactionMode: 'default', branch: null, worktreePath: null,
    activeProviderThreadId: null, lineage: { rootThreadId: threadId, parentThreadId: null, relationshipToParent: null },
    forkedFrom: null, createdBy: 'user', creationSource: 'web', createdAt: now, updatedAt: now,
    archivedAt: null, deletedAt: null },
  runs: [], attempts: [], nodes: [], subagents: [], providerSessions: [], providerThreads: [], providerTurns: [],
  runtimeRequests: [], messages: [], plans: [], turnItems: [deferred], checkpointScopes: [], checkpoints: [],
  contextHandoffs: [], contextTransfers: [], updatedAt: now,
  visibleTurnItems: [{ position: 0, visibility: 'local', sourceThreadId: threadId,
    sourceItemId: local.id, item: deferred }],
})
export const liveEvent = Schema.decodeUnknownSync(Schema.toCodecJson(C.OrchestrationV2DomainEvent))({
  id: 'event-live', type: 'turn-item.updated', threadId, occurredAt: now,
  payload: { ...local, output: 'Live output from original reducer' },
})
