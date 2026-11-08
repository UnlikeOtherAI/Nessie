import assert from 'node:assert/strict'
import test from 'node:test'
import { decodeExecutorT3Routing, decodeExecutorT3ToolInput, executorT3ToolOperations,
  decodeExecutorT3LaneReply, requestTargets, T3_SOURCE_COMMIT, type ExecutorT3ToolRequest } from '@nessie/schemas/t3-session'
import { snapshotT3ToolRequest, t3CodingSessionToolResult } from '../src/t3-session/broker/tool-codec.js'
import { createT3CodingSessionToolGateway, createT3FiniteReadGateway, type T3CodingSessionToolGatewayServices }
  from '../src/t3-session/broker/tool-gateway.js'
import type { AuthorizedActionContext } from '@nessie/schemas'

const routing = decodeExecutorT3Routing({ transportVersion: 1, protocolVersion: 2, sourceRevision: T3_SOURCE_COMMIT,
  executorId: 'c27efe19-cb5e-45a1-8c0c-cf6dd4ed7fa1', environmentId: 'prostředí/原文',
  connectionEpoch: '9007199254740993', runtimeGeneration: 'held:graph', correlationId: 'broker:call', relayOrdinal: 0 })
const operation = executorT3ToolOperations().find(row => row.method === 'orchestration.getThreadTitles')!
const request = () => decodeExecutorT3ToolInput(operation, { executorId: routing.executorId,
  environmentId: routing.environmentId, input: { threadIds: ['vlákno/原文', 'mcp:český/2'] } })

// These are codec/serialization fixtures. Synthetic routing never proves actor,
// source, runtime or native authority, and no callback grants access here.
test('tool request retains original identifiers and order under broker-owned routing', () => {
  const source = request()
  assert.deepEqual(requestTargets(source), [
    { kind: 'thread', id: 'vlákno/原文', scope: 'existing' },
    { kind: 'thread', id: 'mcp:český/2', scope: 'existing' },
  ])
  const decoded = snapshotT3ToolRequest(operation, source, routing)
  assert.equal(decoded.method, 'orchestration.getThreadTitles')
  assert.deepEqual(decoded.input, source.input)
  assert.equal(decoded.environmentId, 'prostředí/原文')
  assert.equal(decoded.connectionEpoch, '9007199254740993')
  assert.equal(decoded.correlationId, 'broker:call')
  assert.notEqual(decoded.input, source.input)
})

test('tool request rejects substituted operations, input routing and wrong environments', () => {
  assert.throws(() => snapshotT3ToolRequest({ ...operation, method: 'orchestration.getThreadProjection' },
    request(), routing), /T3_TOOL_OPERATION_MISMATCH/u)
  assert.throws(() => snapshotT3ToolRequest(operation,
    { ...request(), runtimeGeneration: 'caller-chosen' } as ExecutorT3ToolRequest, routing), /T3_UNKNOWN_FIELD/u)
  assert.throws(() => snapshotT3ToolRequest(operation,
    { ...request(), environmentId: 'other' } as ExecutorT3ToolRequest, routing), /T3_DELIVERY_FENCED/u)
})

test('projected finite tool replies keep original correlation and enforce the shared UTF-8 ceiling', () => {
  const reply = (title: string) => decodeExecutorT3LaneReply({ ...routing, kind: 'result',
    method: 'orchestration.getThreadTitles', result: { 'vlákno/原文': title } })
  const result = t3CodingSessionToolResult(reply('Původní název'))
  assert.equal(result.isError, false)
  assert.equal(JSON.parse(result.content[0]!.text).correlationId, routing.correlationId)
  const oversized = t3CodingSessionToolResult(reply('字'.repeat(50_000)))
  assert.equal(oversized.isError, true)
  assert.equal(oversized.content[0]!.text.includes('字'), false)
})

test('production gateway cannot advertise streams or dispatch a caller-added operation', async () => {
  // Deliberately no services: these negative paths must refuse before admission
  // or database access. This fixture never asserts positive actor authority.
  const gateway = createT3CodingSessionToolGateway({} as T3CodingSessionToolGatewayServices)
  const unsupported = executorT3ToolOperations().find(row => row.method === 'projects.readFile')!
  const names = gateway.boundTools
  assert.equal(names.has(unsupported.name), false)
  assert.equal(names.has('t3_session_rpc_orchestration_subscribeThread'), false)
  const callerCopy = names as Set<string>
  callerCopy.add(unsupported.name)
  assert.equal(gateway.boundTools.has(unsupported.name), false)
  const reply = await gateway.execute({} as AuthorizedActionContext, unsupported, request(), {})
  assert.equal(reply.isError, true)
  assert.equal(JSON.parse(reply.content[0]!.text).error, 'CODING_SESSION_OPERATION_UNBOUND')
})

test('production gateway cancels before service access and does not echo malformed input', async () => {
  const gateway = createT3CodingSessionToolGateway({} as T3CodingSessionToolGatewayServices)
  const actor = { tenant: { teamId: 'synthetic-selected-team' } } as AuthorizedActionContext
  const cancelled = await gateway.execute(actor, operation, request(), { signal: AbortSignal.abort() })
  assert.equal(JSON.parse(cancelled.content[0]!.text).error, 'CODING_SESSION_CALL_CANCELLED')
  const malformed = await gateway.execute(actor, operation,
    { ...request(), runtimeGeneration: 'private-should-not-echo' } as ExecutorT3ToolRequest, {})
  assert.equal(malformed.isError, true)
  assert.equal(malformed.content[0]!.text.includes('private-should-not-echo'), false)
})

test('UI constructor has the same finite inventory and cannot manufacture an MCP grant', async () => {
  const services = {} as T3CodingSessionToolGatewayServices
  const ui = createT3FiniteReadGateway(services)
  const mcp = createT3CodingSessionToolGateway(services)
  assert.deepEqual(ui.boundTools, mcp.boundTools)
  const actor = { actor: { actorType: 'user', actorId: routing.executorId },
    tenant: { teamId: routing.executorId }, actionContext: { agentCredentialId: routing.executorId } } as
    unknown as AuthorizedActionContext
  const denied = await ui.execute(actor, operation, request(), {})
  assert.equal(denied.isError, true)
  assert.equal(JSON.parse(denied.content[0]!.text).error, 'CODING_SESSION_READ_UNAVAILABLE')
  // Neither constructor receives a successful injected authority or a DB stub.
  const cancelled = await ui.execute(actor, operation, request(), { signal: AbortSignal.abort() })
  assert.equal(JSON.parse(cancelled.content[0]!.text).error, 'CODING_SESSION_CALL_CANCELLED')
})
