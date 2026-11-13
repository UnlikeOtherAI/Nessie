import assert from 'node:assert/strict'
import test from 'node:test'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { boundCodingSessionTools, callCodingSessionTool, boundedCodingSessionToolResult,
  type CodingSessionToolGateway } from '../src/coding-session-tool-adapter.js'

const name = 't3_session_command_thread_stop'
const args = { executorId: '38e32aef-a7a4-49c1-95e4-87b38d83f4bf', environmentId: 'env:český/1',
  commandId: 'command:1', input: { type: 'thread.stop', commandId: 'command:1', threadId: 'mcp:český/1' } }
const actor = { tenant: { teamId: 'selected-team', projectId: 'ambient-project' } } as AuthorizedActionContext
const access = { grantedScopes: new Set(['coding_sessions_execute']) }
const text = (value: unknown) => ({ content: [{ type: 'text' as const, text: JSON.stringify(value) }], isError: false })

// Synthetic gateway results prove adapter behavior only. No fixture callback
// proves canonical UOA, provider custody, broker receipts or resource authority.
test('missing bindings advertise nothing and cannot dispatch', async () => {
  assert.deepEqual(boundCodingSessionTools(undefined), [])
  const reply = await callCodingSessionTool(undefined, actor, name, args, access)
  assert.equal(reply.isError, true)
  assert.match(reply.content[0]!.text, /OPERATION_UNBOUND/)
})

test('two same-ID calls reach the owner unchanged, without adapter retries or project narrowing', async () => {
  const calls: unknown[] = []
  const gateway: CodingSessionToolGateway = { boundTools: new Set([name]), execute: async (who, operation, request) => {
    assert.equal(who, actor)
    assert.equal(operation.command, 'thread.stop')
    calls.push(request)
    return text({ commandId: request.commandId, admitted: true })
  } }
  const first = await callCodingSessionTool(gateway, actor, name, args, access)
  assert.deepEqual(await callCodingSessionTool(gateway, actor, name, args, access), first)
  assert.equal(calls.length, 2)
  assert.deepEqual(calls[0], calls[1])
  assert.ok(!('projectId' in (calls[0] as object)))
})

test('binding withdrawal and cancelled calls do not reach the gateway', async () => {
  const boundTools = new Set([name])
  const gateway: CodingSessionToolGateway = { boundTools, execute: async () => { assert.fail('dispatched') } }
  assert.equal(boundCodingSessionTools(gateway).length, 1)
  boundTools.clear()
  assert.match((await callCodingSessionTool(gateway, actor, name, args, access)).content[0]!.text, /UNBOUND/)
  boundTools.add(name)
  assert.match((await callCodingSessionTool(gateway, actor, name, args, {
    ...access,
    signal: AbortSignal.abort(),
  })).content[0]!.text, /CANCELLED/)
})

test('thrown delivery keeps unknown outcome and same command identity without leaking the error', async () => {
  let calls = 0
  const gateway: CodingSessionToolGateway = { boundTools: new Set([name]), execute: async () => {
    calls++
    throw new Error('synthetic-private-provider-response')
  } }
  const reply = await callCodingSessionTool(gateway, actor, name, args, access)
  assert.equal(calls, 1)
  assert.equal(reply.isError, true)
  assert.deepEqual(JSON.parse(reply.content[0]!.text), { error: 'CODING_SESSION_OUTCOME_UNKNOWN',
    commandId: args.commandId, retry: 'reconcile_same_command' })
})

test('streams cannot be collected through the finite adapter', async () => {
  const stream = 't3_session_rpc_orchestration_subscribeThread'
  const gateway: CodingSessionToolGateway = { boundTools: new Set([stream]), execute: async () => {
    assert.fail('stream dispatched without resource owner')
  } }
  assert.deepEqual(boundCodingSessionTools(gateway), [])
  assert.match((await callCodingSessionTool(gateway, actor, stream, {}, access)).content[0]!.text, /UNBOUND/)
})

test('read scopes do not replace an original owner-only read requirement', () => {
  const gateway: CodingSessionToolGateway = {
    boundTools: new Set(['t3_session_rpc_projects_readFile']), execute: async () => { assert.fail('dispatched') },
  }
  const [tool] = boundCodingSessionTools(gateway)
  assert.equal(tool?.scope, 'coding_sessions_read')
  assert.equal(tool?.operation.authority, 'owner')
})

test('finite output ceiling counts UTF-8 bytes and preserves the owner error bit', () => {
  assert.equal(boundedCodingSessionToolResult({ ...text('denied'), isError: true }).isError, true)
  assert.equal(boundedCodingSessionToolResult(text('字'.repeat(50_000))).isError, true)
  assert.equal(boundedCodingSessionToolResult({ content: [{ type: 'image', data: 'bytes' }], isError: false }).isError, true)
})
