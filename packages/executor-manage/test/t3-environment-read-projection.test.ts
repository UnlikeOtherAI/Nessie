import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import * as Schema from 'effect/Schema'
import { ExecutorT3HttpReply, ExecutorT3HttpRequest, ExecutorT3Result,
  decodeExecutorT3Request } from '@nessie/schemas/t3-session'
import { T3ReadReferences } from '../src/t3-session/authorization/read-references.js'
import { t3ReadResultPolicy } from '../src/t3-session/authorization/read-result-policy.js'
import { consumeT3ReadReferences } from '../src/t3-session/authorization/read-reference-authority.js'
import type { T3OperationSourceAccess } from '../src/t3-session/authorization/operation-source.js'
import type { T3CredentialDb } from '../src/t3-session/authorization/credential-store.js'

const routing = { transportVersion: 1, protocolVersion: 2,
  sourceRevision: '25bf84ab07f53f141c20239c63e383823a9d5ea0', executorId: randomUUID(),
  environmentId: 'exact:environment', connectionEpoch: '9007199254740993', runtimeGeneration: 'synthetic',
  correlationId: randomUUID(), relayOrdinal: 0 }
const readRequest = (endpoint: 'threadTranscript' | 'threadHistoryPage') =>
  Schema.decodeUnknownSync(Schema.toCodecJson(ExecutorT3HttpRequest))({ ...routing,
    kind: 'http-request', endpoint, params: { threadId: 'thread:requested' },
    headers: { 'x-t3-orchestration-protocol': '2' },
    ...(endpoint === 'threadHistoryPage' ? { query: { cursor: 'opaque:cursor' } } : {}) })
const projected = (sourceThreadId: string, itemThreadId = sourceThreadId) => ({
  position: 42, visibility: 'inherited', sourceThreadId, sourceItemId: 'item:source',
  item: { id: 'item:source', type: 'system_notice', threadId: itemThreadId, runId: null, nodeId: null,
    providerThreadId: null, providerTurnId: null, nativeItemRef: null, parentItemId: null,
    ordinal: 42, status: 'completed', title: null, startedAt: null, completedAt: null,
    updatedAt: '2026-11-08T12:00:00.000Z', message: 'Retained original text' },
})
const readReply = (endpoint: 'threadTranscript' | 'threadHistoryPage', body: unknown) =>
  Schema.decodeUnknownSync(Schema.toCodecJson(ExecutorT3HttpReply))({ ...routing,
    kind: 'http-result', endpoint, status: 200, headers: {}, body })

test('history checks both inherited owner and item owner without rewriting original pagination', () => {
  const reply = readReply('threadHistoryPage', { snapshotSequence: 91, items: [projected('thread:parent', 'thread:item')],
    nextCursor: 'opaque:next', hasMoreHistory: true })
  const before = Schema.encodeSync(Schema.toCodecJson(ExecutorT3HttpReply))(reply)
  const policy = t3ReadResultPolicy(readRequest('threadHistoryPage'), reply)
  assert.deepEqual([...policy.references.threads], ['thread:parent', 'thread:item'])
  assert.equal(policy.wholeSource, false)
  assert.deepEqual(Schema.encodeSync(Schema.toCodecJson(ExecutorT3HttpReply))(reply), before)
})

test('transcript cannot substitute a different owner even within the same environment', () => {
  const reply = readReply('threadTranscript', { threadId: 'thread:other', title: 'Other',
    updatedAt: '2026-11-08T12:00:00.000Z', items: [] })
  assert.throws(() => t3ReadResultPolicy(readRequest('threadTranscript'), reply),
    { code: 'T3_ENVIRONMENT_SCOPE_DENIED' })
})

test('an exact-thread credential cannot release inherited foreign history or whole-source metadata', async () => {
  const credential = { admissions: [{ scope: { kind: 'thread', threadId: 'thread:requested' },
    environmentId: routing.environmentId }] } as unknown as T3OperationSourceAccess
  const references = new T3ReadReferences()
  references.thread('thread:parent')
  const unused = {} as T3CredentialDb
  await assert.rejects(consumeT3ReadReferences(unused, credential, references, false),
    { code: 'T3_ENVIRONMENT_SCOPE_DENIED' })
  await assert.rejects(consumeT3ReadReferences(unused, credential, new T3ReadReferences(), true),
    { code: 'T3_ENVIRONMENT_SCOPE_DENIED' })
})

test('remote environment references cannot borrow the local whole-source grant', async () => {
  const credential = { admissions: [{ scope: { kind: 'environment' },
    environmentId: routing.environmentId }] } as unknown as T3OperationSourceAccess
  const references = new T3ReadReferences()
  references.environment('environment:foreign')
  await assert.rejects(consumeT3ReadReferences({} as T3CredentialDb, credential, references, false),
    { code: 'T3_ENVIRONMENT_SCOPE_DENIED' })
})

test('original streamed search frames keep sequence, counts and bounded navigation', () => {
  const request = decodeExecutorT3Request({ ...routing, kind: 'request', method: 'orchestration.searchThreadStream',
    input: { threadId: 'thread:requested', query: 'récupération' } })
  const reply = Schema.decodeUnknownSync(Schema.toCodecJson(ExecutorT3Result))({ ...routing,
    kind: 'stream', method: request.method,
    result: { snapshotSequence: 104, complete: false, totalMatches: 2, activeIndex: 0, match: null,
      navigation: [{ entryId: 'entry:opaque', runId: null, startIndex: 0, count: 2 }] } })
  const before = Schema.encodeSync(Schema.toCodecJson(ExecutorT3Result))(reply)
  assert.equal(t3ReadResultPolicy(request, reply).wholeSource, false)
  assert.deepEqual(Schema.encodeSync(Schema.toCodecJson(ExecutorT3Result))(reply), before)
})

test('unknown context records do not become an implicit source-wide read policy', () => {
  assert.throws(() => new T3ReadReferences().context({ version: 1,
    records: [{ kind: 'future-owner', id: 'ctx:unknown', payload: { threadId: 'thread:other' } }] }),
  { code: 'T3_ENVIRONMENT_RESULT_AUTHORITY_UNBOUND' })
})
