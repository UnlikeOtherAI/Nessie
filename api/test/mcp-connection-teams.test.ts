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
    const { tools } = parsed(await client.callTool({ name: 'nessie_tool_section_get',
      arguments: { tools: ['nessie_project_list'] } }))
    assert.ok(!tools[0].inputSchema.required?.includes('teamId'))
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
    teamAccess: 'selected',
    teams: [team(TEAM_A, 'A', true), team(TEAM_B, 'B')],
  })
  try {
    const { tools } = parsed(await client.callTool({ name: 'nessie_tool_section_get',
      arguments: { tools: ['nessie_project_list'] } }))
    assert.ok(tools[0].inputSchema.properties.teamId)
    const runner = (await client.listTools()).tools.find(tool => tool.name === 'nessie_tool_run_read')
    assert.ok(runner?.inputSchema.properties?.teamId)
    const missing = await client.callTool({ name: 'nessie_tool_run_read',
      arguments: { name: 'nessie_project_list', arguments: { teamId: TEAM_A } } })
    assert.equal(missing.isError, true, 'a nested team id cannot stand in for the runner team id')

    const listed = parsed(await client.callTool({ name: 'nessie_team_list', arguments: {} }))
    assert.equal(listed.teamAccess, 'selected')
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
    await client.callTool({ name: 'nessie_tool_run_read',
      arguments: { name: 'nessie_project_list', teamId: TEAM_B, arguments: { teamId: TEAM_A } } })
    assert.deepEqual(asked, [TEAM_B], 'a conflicting nested target never runs')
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

test('a fault while admitting the team never reaches the program', async () => {
  const { client, close } = await connect({
    contextIn: async () => { throw new Error('Invalid `prisma.team.findFirst()` invocation: private detail') },
    teams: [team(TEAM_A, 'A', true)],
  })
  try {
    const refused = await client.callTool({ name: 'nessie_project_list', arguments: {} })
    assert.equal(refused.isError, true)
    assert.equal(parsed(refused).code, 'TEAM_UNAVAILABLE')
    assert.equal(JSON.stringify(refused.content).includes('private detail'), false)
  } finally {
    await close()
  }
})

test('a standing connection with one remaining team refuses missing and departed write targets', async () => {
  const { client, close } = await connect({
    contextIn: async () => assert.fail('an unadmitted write must never enter the remaining team'),
    teams: [team(TEAM_A, 'A')], requireTeamId: true,
  })
  try {
    const write = (target: { teamId?: string }) => client.callTool({ name: 'nessie_tool_run_write',
      arguments: { name: 'nessie_label_write', arguments: { action: 'create', projectId: TEAM_A, name: 'Label', color: '#ffffff' }, ...target } })
    assert.equal(parsed(await write({ teamId: TEAM_B })).code, 'TEAM_NOT_CONNECTED')
    assert.equal(parsed(await write({})).code, 'TEAM_REQUIRED')
  } finally {
    await close()
  }
})


test('discovery on a team path returns the id bound to that path', async () => {
  const { client, close } = await connect({
    contextIn: async () => ({ context: { scopes: [] } as unknown as McpToolContext }),
    pathTeamId: TEAM_A,
    resourceOrigin: 'https://example.test',
    teamAccess: 'fixed',
    teams: [{ ...team(TEAM_A, 'A', true), publicId: 'uoa-team-a' }],
  })
  try {
    const listing = parsed(await client.callTool({ name: 'nessie_team_list', arguments: {} }))
    assert.equal(listing.teamAccess, 'fixed')
    assert.deepEqual(listing.teams, [{ home: true, id: TEAM_A, name: 'A' }])
    const target = parsed(await client.callTool({ name: 'nessie_team_target', arguments: { teamId: TEAM_A } }))
    assert.equal(target.endpoint, `https://example.test/mcp/teams/${TEAM_A}`)
    assert.deepEqual(target.runnerArguments, { teamId: TEAM_A })
  } finally {
    await close()
  }
})
