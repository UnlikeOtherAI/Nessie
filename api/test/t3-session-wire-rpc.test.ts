import assert from 'node:assert/strict'
import test from 'node:test'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as Schema from 'effect/Schema'
import * as Socket from 'effect/socket/Socket'
import { RpcClient, RpcSerialization } from 'effect/rpc'
import { ExecutorT3Error, ExecutorT3Request } from '@nessie/executor-protocol/t3-session'
import { OrchestrationV2GetThreadProjectionError, ThreadId } from '@nessie/t3-session-source/contracts'
import { SocketFrameParts } from '@nessie/t3-session-source/engine'
import { T3GatewayRpcGroup } from '../src/services/t3-session-gateway/rpc.js'
import { dispatchT3Finite, dispatchT3Stream, isT3StreamRequest, prepareT3RpcRequest, t3GatewayOperation,
  t3GatewayRequestPolicy } from '../src/services/t3-session-gateway/dispatch.js'
import type { T3StreamRequest } from '../src/services/t3-session-gateway/contracts.js'
import { T3EnvironmentError } from '@nessie/executor-manage'
import { base, finiteResult, openWire, openWireSocket, route, streamResult, wireFixture } from './support/t3-session-wire.js'

const request = (id: string, tag: string, payload: unknown) =>
  JSON.stringify({ _tag: 'Request', id, tag, payload, headers: [] })

test('direct stream dispatch rejects a finite mutation before opening broker demand', async t => {
  let opened = false
  const { binding } = await wireFixture(t, { stream: async function* () { opened = true } })
  const finite = { ...route, kind: 'request', method: 'vcs.listRefs',
    input: { cwd: 'C:/synthetic/workspace', refresh: true } }
  const iterator = dispatchT3Stream(binding, finite as unknown as T3StreamRequest, binding.invalidated)
  await assert.rejects(iterator.next(), /INVALID_REQUEST/)
  assert.equal(opened, false)
})

test('spent real socket credential fails before websocket upgrade with original auth failure', async t => {
  const { app, closed } = await wireFixture(t, {}, {
    rpc: async () => { throw new T3EnvironmentError('T3_ENVIRONMENT_CREDENTIAL_CONSUMED') },
  })
  const response = await app.inject({ url: `${base}/ws?orchestrationProtocol=2`,
    headers: { upgrade: 'websocket', connection: 'upgrade', 'sec-websocket-version': '13',
      'sec-websocket-key': 'dGhlIHNhbXBsZSBub25jZQ==' } })
  assert.equal(response.statusCode, 401)
  assert.equal(response.json()._tag, 'EnvironmentAuthInvalidError')
  assert.equal(closed(), 0)
})

test('actual Effect client decodes a multipart original result through the mounted RPC registration', async t => {
  const title = 'Příliš žluťoučký 🐉 '.repeat(12_000)
  const { app } = await wireFixture(t, { finite: async message => {
    assert.equal(message.method, 'orchestration.getThreadTitles')
    return finiteResult({ ...message, kind: 'result', result: { 'opaque:thread': title } })
  } })
  const socket = await openWireSocket(app, `${base}/ws?orchestrationProtocol=2&frameParts=1`)
  socket.on('close', () => socket.terminate())
  const parts: string[] = []
  socket.on('message', (data: Buffer) => parts.push(data.toString()))
  const layerSocket = Layer.effect(Socket.Socket,
    Socket.fromWebSocket(Effect.succeed(socket)).pipe(Effect.map(SocketFrameParts.joinSocketFrameParts)))
  const protocol = RpcClient.layerProtocolSocket({ retryTransientErrors: false }).pipe(
    Layer.provide(layerSocket), Layer.provide(RpcSerialization.layerJson),
  )
  const result = await Effect.runPromise(Effect.gen(function* () {
    const client = yield* RpcClient.make(T3GatewayRpcGroup)
    return yield* client['orchestration.getThreadTitles']({ threadIds: [ThreadId.make('opaque:thread')] })
  }).pipe(Effect.provide(protocol), Effect.scoped), { signal: AbortSignal.timeout(5000) })
  assert.equal(result['opaque:thread'], title)
  assert.ok(parts.some(part => part.startsWith('\u001e')))
  assert.ok(parts.every(part => Buffer.byteLength(part) <= 48 * 1024))
})

test('held ACK bounds output at eight chunks; interrupt releases demand without a provider command', async t => {
  let yielded = 0
  let released = false
  let mutations = 0
  const { app } = await wireFixture(t, {
    finite: async () => { mutations++; throw new Error('unexpected mutation') },
    stream: async function* (message, signal) {
      try {
        for (let ordinal = 0; ordinal < 20; ordinal++) {
          signal.throwIfAborted()
          yielded++
          yield streamResult({ ...message, relayOrdinal: ordinal,
            kind: 'stream', result: { kind: 'synchronized' } })
        }
      } finally { released = true }
    },
  })
  const wire = await openWire(app)
  wire.socket.send(request('1', 'orchestration.subscribeThread', { threadId: 'opaque:thread', afterSequence: 0 }))
  await wire.waitFor(() => wire.frames.length >= 8)
  await new Promise<void>(resolve => setImmediate(resolve))
  assert.equal(yielded, 8)
  assert.equal(wire.frames.length, 8)
  wire.socket.send(JSON.stringify({ _tag: 'Ack', requestId: '1' }))
  await wire.waitFor(() => wire.frames.length >= 9)
  assert.equal(yielded, 9)
  wire.socket.send(JSON.stringify({ _tag: 'Interrupt', requestId: '1' }))
  await wire.waitFor(() => wire.frames.some(frame => JSON.parse(frame)._tag === 'Exit'))
  assert.equal(released, true)
  assert.equal(mutations, 0)
  wire.socket.close()
})

test('source failure tags survive Effect Exit encoding and excluded methods never reach the broker', async t => {
  let called = 0
  const { app } = await wireFixture(t, { finite: async message => {
    called++
    return Schema.decodeUnknownSync(ExecutorT3Error)({ ...message, kind: 'error',
      error: new OrchestrationV2GetThreadProjectionError({ threadId: ThreadId.make('opaque:thread'),
        message: 'synthetic source failure' }) })
  } })
  const wire = await openWire(app)
  wire.socket.send(request('1', 'orchestration.getThreadProjection', { threadId: 'opaque:thread' }))
  await wire.waitFor(() => wire.frames.length === 1)
  assert.match(wire.frames[0]!, /OrchestrationV2GetThreadProjectionError/)
  assert.equal(JSON.parse(wire.frames[0]!)._tag, 'Exit')
  wire.socket.send(request('2', 'server.getUsageSummary', {}))
  await wire.waitFor(() => wire.frames.length === 2)
  assert.equal(called, 1)
  wire.socket.close()
})

test('caller command identity survives retries; missing non-command receipt identity is refused', async t => {
  const { binding } = await wireFixture(t)
  const input = { type: 'thread.archive', threadId: ThreadId.make('mcp:thread/opaque'), commandId: 'cmd:archive' }
  const first = await prepareT3RpcRequest(binding, 'orchestration.dispatchCommand',
    input, undefined, binding.invalidated)
  const retry = await prepareT3RpcRequest(binding, 'orchestration.dispatchCommand',
    input, undefined, binding.invalidated)
  assert.equal(first.commandId, retry.commandId)
  assert.notEqual(first.correlationId, retry.correlationId)
  await assert.rejects(prepareT3RpcRequest(binding, 'orchestration.dispatchCommand', input,
    'other-operation', binding.invalidated))
  await assert.rejects(prepareT3RpcRequest(binding, 'orchestration.forceStopThread',
    { threadId: 'opaque:thread' }, undefined, binding.invalidated))
})

test('caller-supplied initiation never enters an original request or the broker admission path', async t => {
  let dispatched = 0
  const { binding } = await wireFixture(t, {
    finite: async () => { dispatched++; throw new Error('unexpected broker call') },
  })
  const read = await prepareT3RpcRequest(binding, 'orchestration.getThreadTitles',
    { threadIds: ['opaque:thread'] }, undefined, binding.invalidated)
  if (isT3StreamRequest(read)) throw new Error('expected finite fixture')
  const forged = { ...read, initiation: { version: 1, entrypoint: 'gateway',
    actorType: 'user', actorId: 'forged-user' } }
  await assert.rejects(dispatchT3Finite(binding, forged, binding.invalidated))
  await assert.rejects(prepareT3RpcRequest(binding, 'orchestration.getThreadTitles',
    { threadIds: ['opaque:thread'], initiation: forged.initiation }, undefined, binding.invalidated))
  assert.equal(dispatched, 0)
})

test('refs refresh requires a receipt at preparation and direct dispatch; strings cannot enable it', async t => {
  let dispatched = 0
  const { binding } = await wireFixture(t, {
    finite: async () => { dispatched++; throw new Error('unexpected broker call') },
  })
  const input = { cwd: 'C:/synthetic/workspace', refresh: true }
  await assert.rejects(prepareT3RpcRequest(binding, 'vcs.listRefs', input, undefined, binding.invalidated))
  // The older generic source ledger accepts this. The shared gateway dispatch
  // still refuses it, including callers that did not use prepareT3RpcRequest.
  const unreceipted = Schema.decodeUnknownSync(ExecutorT3Request)({ ...route,
    kind: 'request', method: 'vcs.listRefs', input })
  assert.equal(isT3StreamRequest(unreceipted), false)
  if (isT3StreamRequest(unreceipted)) throw new Error('expected finite fixture')
  await assert.rejects(dispatchT3Finite(binding, unreceipted, binding.invalidated), /INVALID_REQUEST/)
  await assert.rejects(prepareT3RpcRequest(binding, 'vcs.listRefs',
    { cwd: input.cwd, refresh: 'true' }, 'refs:refresh', binding.invalidated))
  assert.equal(dispatched, 0)
})

test('refs refresh retains its retry identity and demands mutation admission from the broker', async t => {
  const { binding } = await wireFixture(t, { finite: async request => {
    assert.equal(t3GatewayRequestPolicy(request).admission, 'mutation')
    assert.equal(t3GatewayRequestPolicy(request).receipt, 'durable-command-or-delivery')
    assert.equal(request.commandId, 'refs:refresh')
    // A receipt ID does not prove a mutation grant. Preserve this refusal.
    throw new Error('synthetic mutation admission denied')
  } })
  const input = { cwd: 'C:/synthetic/workspace', refresh: true }
  const first = await prepareT3RpcRequest(binding, 'vcs.listRefs', input, 'refs:refresh', binding.invalidated)
  const retry = await prepareT3RpcRequest(binding, 'vcs.listRefs', input, 'refs:refresh', binding.invalidated)
  assert.equal(first.commandId, retry.commandId)
  assert.notEqual(first.correlationId, retry.correlationId)
  if (isT3StreamRequest(first)) throw new Error('expected finite fixture')
  await assert.rejects(dispatchT3Finite(binding, first, binding.invalidated), /mutation admission denied/)
})

test('refs read keeps owner authority and needs no receipt; tool metadata declares the refresh condition', async t => {
  const { binding } = await wireFixture(t)
  for (const input of [{ cwd: 'C:/synthetic/workspace' }, { cwd: 'C:/synthetic/workspace', refresh: false }]) {
    const request = await prepareT3RpcRequest(binding, 'vcs.listRefs', input, undefined, binding.invalidated)
    assert.equal(request.commandId, undefined)
    const policy = t3GatewayRequestPolicy(request)
    assert.equal(policy.admission, 'read')
    assert.equal(policy.authority, 'owner')
    assert.equal(policy.receipt, 'none')
  }
  const descriptor = t3GatewayOperation('vcs.listRefs')
  assert.equal(descriptor.receipt, 'conditional-refresh')
  assert.equal(descriptor.annotations?.readOnlyHint, false)
  assert.deepEqual(descriptor.inputPolicies, [{ when: { field: 'refresh', equals: true },
    admission: 'mutation', receipt: 'durable-command-or-delivery' }])
})

test('executor-lane loss closes a healthy public socket and releases the binding', async t => {
  const fixture = await wireFixture(t)
  const wire = await openWire(fixture.app)
  const closed = new Promise<number>(resolve => wire.socket.once('close', resolve))
  fixture.invalidation.abort()
  assert.equal(await closed, 1013)
  await new Promise<void>(resolve => setImmediate(resolve))
  assert.equal(fixture.closed(), 1)
})

test('canonical lease rejection closes an admitted socket before broker dispatch', async t => {
  let revoked = false
  let dispatched = 0
  const fixture = await wireFixture(t, {
    current: async () => { if (revoked) throw new Error('synthetic lease revoked'); return route },
    finite: async () => { dispatched++; throw new Error('revoked request reached broker') },
  })
  const wire = await openWire(fixture.app)
  const closed = new Promise<number>(resolve => wire.socket.once('close', resolve))
  revoked = true
  wire.socket.send(request('stale-lease', 'server.probe', {}))
  assert.equal(await closed, 1013)
  assert.equal(dispatched, 0)
  assert.equal(wire.frames.length, 0)
})

test('protocol mismatch returns original 426 before consuming any ticket', async t => {
  let consumed = false
  const { app } = await wireFixture(t, {}, { rpc: async () => { consumed = true; throw new Error('unreachable') } })
  const response = await app.inject({ url: `${base}/ws?orchestrationProtocol=1` })
  assert.equal(response.statusCode, 426)
  assert.deepEqual(response.json(), { code: 'orchestration_protocol_incompatible',
    message: 'Update this client to one that supports orchestration protocol 2.', orchestrationProtocolVersion: 2 })
  assert.equal(consumed, false)
})

test('interrupting an idle source pull aborts it and runs iterator cleanup', async t => {
  let entered!: () => void
  const reading = new Promise<void>(resolve => { entered = resolve })
  let released = false
  const { app } = await wireFixture(t, { stream: async function* (_request, signal) {
    try {
      entered()
      await new Promise<void>((_resolve, reject) => {
        const abort = () => reject(new Error('synthetic pull cancelled'))
        signal.addEventListener('abort', abort, { once: true })
        if (signal.aborted) abort()
      })
    } finally { released = true }
  } })
  const wire = await openWire(app)
  wire.socket.send(request('waiting', 'orchestration.subscribeThread', { threadId: 'opaque:thread' }))
  await reading
  wire.socket.send(JSON.stringify({ _tag: 'Interrupt', requestId: 'waiting' }))
  await wire.waitFor(() => wire.frames.some(frame => JSON.parse(frame)._tag === 'Exit'))
  assert.equal(released, true)
  wire.socket.close()
})
