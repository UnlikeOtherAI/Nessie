import assert from 'node:assert/strict'
import test from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import type { AgentAccessScope } from '@prisma/client'
import type { CodingSessionToolGateway } from '@nessie/executor-manage/coding-session-tools'
import { buildNessieMcpServer, nessieMcpTools } from '../src/mcp/server.js'
import type { McpToolContext } from '../src/mcp/tool-context.js'

const operation = 't3_session_command_thread_stop'
const name = `nessie_${operation}`
const args = { executorId: '38e32aef-a7a4-49c1-95e4-87b38d83f4bf', environmentId: 'env:原本',
  commandId: 'command:český', input: { type: 'thread.stop', commandId: 'command:český', threadId: 'mcp:原本/český' } }

test('ordinary MCP composition does not advertise unbound session operations', () => {
  assert.ok(!nessieMcpTools().some(tool => tool.name.startsWith('nessie_t3_session_')))
})

test('registered MCP wire checks scopes each call and preserves same-ID retry and unknown outcomes', async () => {
  const calls: unknown[] = []
  let scopes: AgentAccessScope[] = []
  let loseReply = false
  const boundTools = new Set([operation])
  const gateway: CodingSessionToolGateway = { boundTools, execute: async (_actor, _operation, request) => {
    calls.push(request)
    if (loseReply) throw new Error('synthetic-private-error')
    return { content: [{ type: 'text', text: JSON.stringify({ commandId: request.commandId, state: 'admitted' }) }],
      isError: false }
  } }
  // A synthetic gateway qualifies only MCP registration and transport plumbing.
  // Credential issuance and UOA authority need their separate database journeys.
  const server = buildNessieMcpServer({ teams: [], contextIn: async () => ({ context: {
    scopes, codingSessions: gateway, actorContext: { tenant: { teamId: 'selected-team' } },
  } as unknown as McpToolContext }) }, gateway)
  const client = new Client({ name: 'coding-session-wire-fixture', version: '1' })
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  try {
    await server.connect(serverTransport)
    await client.connect(clientTransport)
    const listed = await client.listTools()
    assert.ok(listed.tools.some(tool => tool.name === name))
    const invoke = () => client.callTool({ name, arguments: { arguments: args } })
    assert.equal((await invoke()).isError, true)
    scopes = ['coding_sessions_read']
    assert.equal((await invoke()).isError, true)
    assert.equal(calls.length, 0)
    scopes = ['coding_sessions_execute']
    const first = await invoke()
    assert.equal(first.isError, false)
    assert.deepEqual(await invoke(), first)
    assert.equal(calls.length, 2)
    assert.deepEqual(calls[0], calls[1])
    loseReply = true
    const unknown = await invoke()
    assert.equal(unknown.isError, true)
    assert.match(JSON.stringify(unknown), /OUTCOME_UNKNOWN/)
    assert.ok(!JSON.stringify(unknown).includes('synthetic-private-error'))
    scopes = []
    assert.equal((await invoke()).isError, true)
    assert.equal(calls.length, 3)
    scopes = ['coding_sessions_execute']
    boundTools.clear()
    assert.equal((await invoke()).isError, true)
    assert.equal(calls.length, 3)
  } finally {
    await client.close()
    await server.close()
  }
})
