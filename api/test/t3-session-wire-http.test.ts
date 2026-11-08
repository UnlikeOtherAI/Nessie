import assert from 'node:assert/strict'
import test from 'node:test'
import * as Schema from 'effect/Schema'
import { T3EnvironmentError } from '@nessie/executor-manage'
import { EnvironmentAuthInvalidError, EnvironmentResourceNotFoundError,
  OrchestrationV2ThreadHistoryPage } from '@nessie/t3-session-source/contracts'
import { ExecutorT3HttpReply, ExecutorT3HttpFailure } from '@nessie/executor-protocol/t3-session'
import { base, protocolHeaders, route, wireFixture } from './support/t3-session-wire.js'

test('mounted history uses exact opaque IDs, original compact codec and a raw body', async t => {
  const threadId = 'mcp:thread/žluťoučký%2F'
  const page = Schema.decodeUnknownSync(OrchestrationV2ThreadHistoryPage)({
    snapshotSequence: 9, nextCursor: 'cursor:next/opaque', hasMoreHistory: true, idTable: true,
    items: [{ position: 7, visibility: 'local', sourceThreadId: threadId, sourceItemId: 'item:one',
      item: { id: 'item:one', threadId, type: 'system_notice', message: 'synthetic fixture',
        runId: null, nodeId: null, providerThreadId: null, providerTurnId: null, nativeItemRef: null,
        parentItemId: null, ordinal: 0, status: 'completed', title: null, startedAt: null,
        completedAt: null, updatedAt: '2026-11-07T12:00:00Z' } }],
  })
  const { app, closed } = await wireFixture(t, { http: async request => {
    assert.equal(request.endpoint, 'threadHistoryPage')
    if (request.endpoint !== 'threadHistoryPage') throw new Error('wrong endpoint')
    assert.equal(request.params.threadId, threadId)
    assert.deepEqual(request.query, {
      cursor: 'opaque/先', compactIds: '1', throughEntryId: 'item:one', view: 'activity',
    })
    assert.deepEqual(request.headers, protocolHeaders)
    return Schema.decodeUnknownSync(Schema.toType(ExecutorT3HttpReply))({
      ...request, kind: 'http-result', status: 200, headers: {}, body: page,
    })
  } })
  const response = await app.inject({ url: `${base}/api/orchestration/threads/${encodeURIComponent(threadId)}/history`
    + '?cursor=opaque%2F%E5%85%88&compactIds=1&throughEntryId=item%3Aone&view=activity',
  headers: { ...protocolHeaders, authorization: 'synthetic-never-relayed', dpop: 'synthetic-proof' } })
  assert.equal(response.statusCode, 200)
  const raw = response.json()
  assert.equal(Object.hasOwn(raw, 'data'), false)
  assert.ok(raw.ids.length > 0)
  const restored = Schema.decodeUnknownSync(Schema.toCodecJson(OrchestrationV2ThreadHistoryPage))(raw)
  assert.equal(restored.items[0]?.sourceThreadId, threadId)
  assert.equal(restored.nextCursor, 'cursor:next/opaque')
  assert.equal(closed(), 1)
})

test('original typed failures retain status and tags; offline is never not-found', async t => {
  const { app } = await wireFixture(t, { http: async request => {
    const body = new EnvironmentResourceNotFoundError({
      code: 'not_found', reason: 'thread_not_found', traceId: 'fixture',
    })
    return Schema.decodeUnknownSync(Schema.toType(ExecutorT3HttpFailure))({
      ...request, kind: 'http-error', status: 404, headers: {}, body,
    })
  } })
  const response = await app.inject({ url: `${base}/api/orchestration/threads/missing`, headers: protocolHeaders })
  assert.equal(response.statusCode, 404)
  assert.equal(response.json()._tag, 'EnvironmentResourceNotFoundError')
  const offline = await wireFixture(t)
  const failed = await offline.app.inject({ url: `${base}/api/orchestration/shell`, headers: protocolHeaders })
  assert.equal(failed.statusCode, 500)
  assert.equal(failed.json()._tag, 'EnvironmentInternalError')
  assert.equal(failed.body.includes('not configured'), false)
})

test('admission denial occurs before dispatch and preserves the original auth failure', async t => {
  let called = false
  const { app } = await wireFixture(t, { http: async () => { called = true; throw new Error('unreachable') } }, {
    http: async () => { throw new EnvironmentAuthInvalidError({ code: 'auth_invalid',
      reason: 'invalid_credential', traceId: 'fixture-denied' }) },
  })
  const response = await app.inject({ url: `${base}/api/orchestration/shell`, headers: protocolHeaders })
  assert.equal(response.statusCode, 401)
  assert.equal(response.json()._tag, 'EnvironmentAuthInvalidError')
  assert.equal(called, false)
})

test('a revoked response never releases successful history', async t => {
  let revoke = () => {}
  const fixture = await wireFixture(t, { http: async request => {
    revoke()
    return Schema.decodeUnknownSync(ExecutorT3HttpReply)({ ...request, kind: 'http-result', status: 200,
      headers: {}, body: { schemaVersion: 2, snapshotSequence: 1, projects: [], threads: [], archivedThreads: [] } })
  } })
  revoke = () => fixture.invalidation.abort()
  const response = await fixture.app.inject({ url: `${base}/api/orchestration/shell`, headers: protocolHeaders })
  assert.equal(response.statusCode, 500)
  assert.equal(response.json()._tag, 'EnvironmentInternalError')
})

test('real credential errors use original auth codecs and missing grants remain internal failures', async t => {
  for (const [code, status, tag] of [
    ['T3_ENVIRONMENT_CREDENTIAL_INVALID', 401, 'EnvironmentAuthInvalidError'],
    ['T3_ENVIRONMENT_PROOF_REPLAY', 401, 'EnvironmentAuthInvalidError'],
    ['T3_ENVIRONMENT_CREDENTIAL_CONSUMED', 401, 'EnvironmentAuthInvalidError'],
    ['T3_ENVIRONMENT_SCOPE_DENIED', 400, 'EnvironmentRequestInvalidError'],
    ['T3_ENVIRONMENT_SOURCE_GRANT_UNBOUND', 500, 'EnvironmentInternalError'],
    ['T3_ENVIRONMENT_TRANSPORT_UNBOUND', 500, 'EnvironmentInternalError'],
    ['T3_ENVIRONMENT_RESULT_AUTHORITY_UNBOUND', 500, 'EnvironmentInternalError'],
    ['T3_ENVIRONMENT_NATIVE_AUTHORITY_UNBOUND', 500, 'EnvironmentInternalError'],
    ['T3_ENVIRONMENT_AUTHORITY_UNAVAILABLE', 500, 'EnvironmentInternalError'],
    ['T3_ENVIRONMENT_OFFLINE', 500, 'EnvironmentInternalError'],
    ['T3_ENVIRONMENT_SOURCE_UNAVAILABLE', 500, 'EnvironmentInternalError'],
    ['T3_ENVIRONMENT_SOURCE_CONFLICT', 500, 'EnvironmentInternalError'],
    ['T3_ENVIRONMENT_CAPTURE_INCOMPLETE', 500, 'EnvironmentInternalError'],
  ] as const) {
    const { app } = await wireFixture(t, {}, {
      http: async () => { throw new T3EnvironmentError(code) },
    })
    const response = await app.inject({ url: `${base}/api/orchestration/shell`, headers: protocolHeaders })
    assert.equal(response.statusCode, status, code)
    assert.equal(response.json()._tag, tag, code)
    assert.equal(response.headers['cache-control'], 'no-store')
    assert.equal(Object.hasOwn(response.json(), 'data'), false)
    assert.equal(response.body.includes(code), false)
  }
})

test('epoch changes during a read withhold its otherwise valid response', async t => {
  let epoch = route.connectionEpoch
  const { app } = await wireFixture(t, {
    current: async () => ({ ...route, connectionEpoch: epoch }),
    http: async request => {
      epoch = '9007199254740994'
      return Schema.decodeUnknownSync(ExecutorT3HttpReply)({ ...request, kind: 'http-result', status: 200,
        headers: {}, body: { schemaVersion: 2, snapshotSequence: 1, projects: [], threads: [], archivedThreads: [] } })
    },
  })
  const response = await app.inject({ url: `${base}/api/orchestration/shell`, headers: protocolHeaders })
  assert.equal(response.statusCode, 500)
  assert.equal(response.json()._tag, 'EnvironmentInternalError')
})

test('protocol and history-query decoding fail before dispatch with the original empty 400', async t => {
  let called = false
  const { app } = await wireFixture(t, { http: async () => { called = true; throw new Error('unreachable') } })
  for (const options of [
    { url: `${base}/api/orchestration/shell`, headers: { 'x-t3-orchestration-protocol': '1' } },
    { url: `${base}/api/orchestration/threads/opaque/history`, headers: protocolHeaders },
  ]) {
    const response = await app.inject(options)
    assert.equal(response.statusCode, 400)
    assert.equal(response.body, '')
  }
  assert.equal(called, false)
})
