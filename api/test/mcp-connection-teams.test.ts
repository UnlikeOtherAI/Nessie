import assert from 'node:assert/strict'
import test from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'

import type { McpConnection } from '../src/mcp/connection-teams.js'
import { buildNessieMcpServer } from '../src/mcp/server.js'
import type { McpToolContext } from '../src/mcp/tool-context.js'
import type { AgentConnectionTeam } from '../src/services/mcp-agent/agent-teams.js'

// What an MCP client sees of a connection's teams: nothing changes for a
// connection in one team, and one in several names its team on every call
// rather than having one picked for it.
const TEAM_A = '10000000-0000-4000-8000-00000000000a'
const TEAM_B = '10000000-0000-4000-8000-00000000000b'
const team = (teamId: string, name: string, home = false): AgentConnectionTeam =>
  ({ home, name, projectId: teamId, teamId })

const connect = async (connection: McpConnection) => {
  const server = buildNessieMcpServer(connection)
  const client = new Client({ name: 'teams-test', version: '1' })
  const [caller, service] = InMemoryTransport.createLinkedPair()
  await server.connect(service)
  await client.connect(caller)
  return { client, close: async () => { await client.close(); await server.close() } }
}

const parsed = (result: Awaited<ReturnType<Client['callTool']>>) =>
  JSON.parse((result.content as { text: string }[])[0]!.text)

test('a connection in one team takes no team, and runs in it', async () => {
  const asked: (AgentConnectionTeam | null)[] = []
  const { client, close } = await connect({
    contextIn: async (chosen) => {
      asked.push(chosen)
      return { context: { scopes: [] } as unknown as McpToolContext }
    },
    teams: [team(TEAM_A, 'A', true)],
  })
  try {
    const { tools } = await client.listTools()
    const projectList = tools.find((tool) => tool.name === 'nessie_project_list')!
    assert.equal('teamId' in (projectList.inputSchema.properties ?? {}), false)
    await client.callTool({ name: 'nessie_project_list', arguments: {} })
    assert.deepEqual(asked.map((chosen) => chosen?.teamId), [TEAM_A])
  } finally {
    await close()
  }
})

test('a connection in several teams requires one on every call', async () => {
  const asked: string[] = []
  const { client, close } = await connect({
    contextIn: async (chosen) => {
      asked.push(chosen!.teamId)
      return { context: { scopes: [] } as unknown as McpToolContext }
    },
    teams: [team(TEAM_A, 'A', true), team(TEAM_B, 'B')],
  })
  try {
    const { tools } = await client.listTools()
    const projectList = tools.find((tool) => tool.name === 'nessie_project_list')!
    assert.ok(projectList.inputSchema.required?.includes('teamId'), 'the schema says a team is required')

    const listed = parsed(await client.callTool({ name: 'nessie_team_list', arguments: {} }))
    assert.deepEqual(listed.teams, [
      { home: true, id: TEAM_A, name: 'A' },
      { home: false, id: TEAM_B, name: 'B' },
    ])

    const foreign = await client.callTool({
      name: 'nessie_project_list',
      arguments: { teamId: '10000000-0000-4000-8000-0000000000ff' },
    })
    assert.equal(foreign.isError, true)
    assert.equal(parsed(foreign).code, 'TEAM_NOT_CONNECTED')

    await client.callTool({ name: 'nessie_project_list', arguments: { teamId: TEAM_B } })
    assert.deepEqual(asked, [TEAM_B], 'only the named team is entered; nothing defaults')
  } finally {
    await close()
  }
})

test('a team the person can no longer reach refuses the call, not the connection', async () => {
  const { client, close } = await connect({
    contextIn: async () => ({ code: 'AGENT_TEAM_REVOKED', error: 'gone' }),
    teams: [team(TEAM_A, 'A', true)],
  })
  try {
    const refused = await client.callTool({ name: 'nessie_project_list', arguments: {} })
    assert.equal(refused.isError, true)
    assert.equal(parsed(refused).code, 'AGENT_TEAM_REVOKED')
  } finally {
    await close()
  }
})
