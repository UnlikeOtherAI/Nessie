import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { PrismaClient, type AgentAccessScope } from '@prisma/client'
import { DEFAULT_TEAM_DATA_CONFIG } from '@nessie/config'
import { TABLE_TOOL_DEFINITIONS } from '@nessie/runtime'
import { TABLE_CHANGED_EVENT, TABLE_TOOL_IDS, type AuthorizedActionContext, type WsScope } from '@nessie/schemas'
import { createTeamDataConnections, dropTeamDatabase, resolveTeamDataSettings } from '@nessie/team-data'

import { TABLE_TOOL_TIME_ZONE, parseTableToolCall, runTableTool } from '@nessie/team-data/tools'

import { McpScopeError } from '../src/mcp/scopes.js'
import { buildNessieMcpServer, nessieMcpTools, toolAnnotations } from '../src/mcp/server.js'
import type { McpToolContext } from '../src/mcp/tool-context.js'
import { tableViewerFor } from '../src/services/tables/viewer.js'

// The `nessie_table_*` mirrors: the plan's titles, effects and scopes, and
// one call end to end against a real team database, as the paired person.
// docs/plans/2026-11-17-team-databases/access-and-agents.md → "MCP tools"

const tool = (name: string) => {
  const found = nessieMcpTools().find((candidate) => candidate.name === name)
  assert.ok(found, `${name} is not registered`)
  return found
}

const PLAN: Array<[string, string, 'read' | 'write' | 'delete', AgentAccessScope]> = [
  ['nessie_table_list', 'List tables', 'read', 'documents_read'],
  ['nessie_table_describe', 'Describe a table', 'read', 'documents_read'],
  ['nessie_table_query', 'Query a table', 'read', 'documents_read'],
  ['nessie_table_create', 'Create a table', 'write', 'documents_write'],
  ['nessie_table_alter', 'Change a table', 'delete', 'documents_write'],
  ['nessie_table_export', 'Export a table', 'read', 'documents_read'],
  ['nessie_table_rows_write', 'Write table rows', 'delete', 'documents_write'],
  ['nessie_table_import', 'Import into a table', 'write', 'documents_write'],
  ['nessie_table_view_save', 'Save a table view', 'write', 'documents_write'],
]

test('each mirror carries the plan’s title, effect and scope, checked before anything else', async () => {
  for (const [name, title, effect, scope] of PLAN) {
    const mirror = tool(name)
    assert.equal(mirror.title, title)
    assert.equal(mirror.effect, effect, name)
    assert.deepEqual(toolAnnotations(mirror.effect), effect === 'read' ? { readOnlyHint: true }
      : { destructiveHint: effect === 'delete', readOnlyHint: false })
    // No other scope, and nothing behind the scope: the refusal comes before a database is looked at.
    const others = (['documents_read', 'documents_write', 'boards_read', 'boards_write'] as AgentAccessScope[])
      .filter((held) => held !== scope)
    await assert.rejects(mirror.run({ scopes: others } as unknown as McpToolContext, {}),
      (error: unknown) => error instanceof McpScopeError && error.required === scope)
  }
})

test('a document source requires both document scopes before resolving a table import', async () => {
  for (const [scopes, required] of [
    [['documents_write'], 'documents_read'],
    [['documents_read'], 'documents_write'],
  ] as const) {
    await assert.rejects(tool('nessie_table_import').run({ scopes: [...scopes] } as unknown as McpToolContext, {
      source: { pageId: randomUUID() },
    }), (error: unknown) => error instanceof McpScopeError && error.required === required)
  }
})

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

runDatabaseTest('a paired person creates a table, writes rows and queries them, through the mirrors', async (t) => {
  const prisma = new PrismaClient()
  const org = await prisma.organization.create({ data: { name: `mcp-tables ${randomUUID()}` } })
  const anchor = await prisma.project.create({ data: { name: 'Anchor', organizationId: org.id } })
  const team = await prisma.team.create({ data: { name: 'Hospody', projectId: anchor.id } })
  const user = await prisma.user.create({ data: { displayName: 'Mira', email: `mcp-tables-${randomUUID()}@example.test` } })
  await prisma.organizationMember.create({ data: { organizationId: org.id, role: 'member', userId: user.id } })
  const config = { database: { url: process.env.DATABASE_URL!, poolMax: 10, poolMin: 0, slowQueryMs: 0 },
    teamData: DEFAULT_TEAM_DATA_CONFIG }
  const teamData = createTeamDataConnections({ config, prisma, encryptionKeyRing: 'mcp-tables-test-ring-not-a-secret-0123456789',
    settings: { ...resolveTeamDataSettings(config), enabled: true } })
  t.after(async () => {
    await teamData.close()
    await dropTeamDatabase(teamData, team.id)
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.user.delete({ where: { id: user.id } })
    await prisma.$disconnect()
  })
  const published: Array<{ scopes: WsScope[]; event: string }> = []
  const context = {
    actorContext: { actor: { actorType: 'user', actorId: user.id, roles: ['member'] },
      tenant: { organizationId: org.id, teamId: team.id }, actionContext: { requestId: randomUUID() } },
    prisma,
    teamData,
    realtime: { publishWs: async (scopes: WsScope[], input: { event: string }) => {
      published.push({ scopes, event: input.event })
    } },
    scopes: ['documents_read', 'documents_write'],
  } as unknown as McpToolContext & { actorContext: AuthorizedActionContext }

  const created = await tool('nessie_table_create').run(context, { name: 'Hospody', description: 'Jedna na řádek.',
    columns: [{ name: 'Název', key: 'nazev', kind: 'text' }, { name: 'Místa', key: 'mista', kind: 'integer' }] })
  assert.equal((created as { table: { key: string; createdBy: string } }).table.key, 'hospody')
  assert.equal((created as { table: { createdBy: string } }).table.createdBy, `user:${user.id}`,
    'the paired person is the actor')
  const rows = Array.from({ length: 300 }, (_, index) => ({ values: { nazev: `Hospoda č. ${index}`, mista: index } }))
  const written = await tool('nessie_table_rows_write').run(context, { table: 'hospody', mode: 'insert', rows })
  assert.equal((written as { accepted: number }).accepted, 300)
  assert.ok(published.some((entry) => entry.event === TABLE_CHANGED_EVENT
    && entry.scopes.some((scope) => scope.kind === 'team')), 'table.changed goes to the team')

  // The person's own limit: past an agent's 200 rows.
  const page = await tool('nessie_table_query').run(context, { query: { version: '0', mode: 'records', from: 'hospody',
    take: 250 } })
  assert.equal((page as { rows: unknown[]; total: number }).rows.length, 250)
  assert.equal((page as { total: number }).total, 300)

  // The mirror answers what the one implementation answers, which the builtin answers too.
  const described = await tool('nessie_table_describe').run(context, { table: 'hospody' })
  const shared = await runTableTool({ teamData, prisma }, await tableViewerFor(prisma, context.actorContext, team.id),
    parseTableToolCall('table_describe', { table: 'hospody' }), { answerLimit: null, timeZone: TABLE_TOOL_TIME_ZONE })
  assert.deepEqual(described, shared.result)

  const refused = await tool('nessie_table_describe').run(context, { table: 'neni_tu' })
  assert.equal((refused as { code: string }).code, 'not_available')
})

test('the Tables section and tools are available only with Tables enabled', async () => {
  const listed = async (tablesEnabled: boolean | undefined) => {
    const server = buildNessieMcpServer({ teams: [], tablesEnabled, scopes: [],
      contextIn: async () => ({ context: { scopes: [] } as unknown as McpToolContext }) })
    const client = new Client({ name: 'tables-off-test', version: '1' })
    const [caller, service] = InMemoryTransport.createLinkedPair()
    await server.connect(service)
    await client.connect(caller)
    try {
      const read = async (args: Record<string, unknown>) => JSON.parse((
        (await client.callTool({ name: 'nessie_tool_section_list', arguments: args })).content as { text: string }[])[0]!.text)
      const { sections } = await read({}) as { sections: { id: string }[] }
      const section = sections.some(({ id }) => id === 'tables')
        ? await read({ section: 'tables' }) as { tools: { name: string }[] } : undefined
      if (!section) {
        const args = { table: 'disabled' }
        const direct = await client.callTool({ name: 'nessie_table_describe', arguments: args })
        const runner = await client.callTool({ name: 'nessie_tool_run_read',
          arguments: { name: 'nessie_table_describe', arguments: args } })
        assert.match(JSON.stringify(direct), /not found/)
        assert.match(JSON.stringify(runner), /MCP_TOOL_NOT_FOUND/)
      }
      return section?.tools.map(({ name }) => name) ?? []
    } finally {
      await client.close()
      await server.close()
    }
  }
  assert.deepEqual((await listed(true)).sort(), PLAN.map(([name]) => name).sort())
  assert.deepEqual(await listed(false), [])
  assert.deepEqual(await listed(undefined), [], 'a connection that does not say Tables are on lists none')
})

test('the nine builtins and the nine mirrors are one set of tools, with the same arguments', () => {
  const mirrors = nessieMcpTools().filter((entry) => entry.name.startsWith('nessie_table_'))
  assert.deepEqual(TABLE_TOOL_DEFINITIONS.map((definition) => definition.id).sort(), [...TABLE_TOOL_IDS].sort())
  assert.deepEqual(mirrors.map((mirror) => mirror.name).sort(), TABLE_TOOL_IDS.map((id) => `nessie_${id}`).sort())
  // A paired program gets its export's file back instead of having it filed in Documents.
  const surfaceOnly: Record<string, string[]> = { table_export: ['saveTo'] }
  for (const definition of TABLE_TOOL_DEFINITIONS) {
    const mirror = mirrors.find((entry) => entry.name === `nessie_${definition.id}`)!
    const offered = Object.keys(definition.parameters.properties)
      .filter((key) => !(surfaceOnly[definition.id] ?? []).includes(key)).sort()
    assert.deepEqual(Object.keys(mirror.inputSchema).sort(), offered, `${definition.id} takes what its mirror takes`)
    assert.equal(mirror.effect === 'read', definition.safe, `${definition.id} reads on both surfaces, or on neither`)
  }
})
