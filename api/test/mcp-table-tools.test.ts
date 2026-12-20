import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test, { type TestContext } from 'node:test'

import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { PrismaClient, type AgentAccessScope } from '@prisma/client'
import { DEFAULT_TEAM_DATA_CONFIG } from '@nessie/config'
import { TABLE_TOOL_DEFINITIONS } from '@nessie/runtime'
import {
  TABLE_CHANGED_EVENT, TABLE_COLUMN_KINDS, TABLE_TEXT_FORMATS, TABLE_TOOL_IDS, TableAlterToolInputSchema,
  TableWriteRowsRequestSchema, type AuthorizedActionContext, type WsScope,
} from '@nessie/schemas'
import { createTeamDataConnections, dropTeamDatabase, resolveTeamDataSettings } from '@nessie/team-data'

import { TABLE_TOOL_TIME_ZONE, parseTableToolCall, runTableTool } from '@nessie/team-data/tools'
import type { ZodEnum } from 'zod'

import type { McpConnection } from '../src/mcp/connection-teams.js'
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

// The two tools that can remove data declare `write` and name their runner per
// mode or action (`RUNNER_OF` below); the plan's table says which of their
// values take the delete runner.
const PLAN: Array<[string, string, 'read' | 'write' | 'delete', AgentAccessScope]> = [
  ['nessie_table_list', 'List tables', 'read', 'documents_read'],
  ['nessie_table_describe', 'Describe a table', 'read', 'documents_read'],
  ['nessie_table_query', 'Query a table', 'read', 'documents_read'],
  ['nessie_table_create', 'Create a table', 'write', 'documents_write'],
  ['nessie_table_alter', 'Change a table', 'write', 'documents_write'],
  ['nessie_table_export', 'Export a table', 'read', 'documents_read'],
  ['nessie_table_rows_write', 'Write table rows', 'write', 'documents_write'],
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

/**
 * MC-V1 and MC-V2 of docs/plans/2026-12-10-mcp-sections-and-skills/evals.md.
 * The two tools were `delete` for every call, so an insert needed the delete
 * runner and a client asked before it. The runner now follows the mode or
 * action: removing is the delete runner's; keeping, changing and restoring are
 * the write runner's.
 */
type Runner = 'write' | 'delete'
const RUNNER_OF: Record<string, { key: string; runners: Record<string, Runner> }> = {
  nessie_table_rows_write: {
    key: 'mode',
    runners: {
      insert: 'write', update: 'write', upsert: 'write', restore: 'write', updateWhere: 'write',
      delete: 'delete', deleteWhere: 'delete',
    },
  },
  nessie_table_alter: {
    key: 'action',
    runners: {
      add_column: 'write', update_column: 'write', restore_column: 'write', update_table: 'write', restore_table: 'write',
      remove_column: 'delete', delete_table: 'delete',
    },
  },
}

test('MC-V2: every mode and action a table write tool offers is classified for a runner', () => {
  // What the shared parser accepts, which is what the builtin offers too.
  const shared = {
    nessie_table_rows_write: TableWriteRowsRequestSchema.options.map((option) => option.shape.mode.value),
    nessie_table_alter: TableAlterToolInputSchema.options.map((option) => option.shape.action.value),
  }
  for (const name of ['nessie_table_rows_write', 'nessie_table_alter'] as const) {
    const { key, runners } = RUNNER_OF[name]
    const mirror = tool(name)
    assert.equal(mirror.effect, 'write', `${name} is a write that sometimes needs the delete runner`)
    assert.ok(mirror.effectForInput, `${name} names its runner per ${key}`)
    // Read off the schema the model is shown: a value added there is classified, or fails here.
    const offered = (mirror.inputSchema[key] as ZodEnum<[string, ...string[]]>).options
    assert.deepEqual(offered, shared[name], `${name} offers what the shared parser accepts`)
    assert.deepEqual([...offered].sort(), Object.keys(runners).sort())
    for (const value of offered) {
      assert.equal(mirror.effectForInput({ table: 't', [key]: value }), runners[value], `${name} ${value}`)
    }
  }
  // A type change that empties values removes data, so it takes the delete runner.
  const alter = tool('nessie_table_alter').effectForInput!
  assert.equal(alter({ table: 't', action: 'update_column', emptyUnconvertible: true }), 'delete')
  assert.equal(alter({ table: 't', action: 'update_column', emptyUnconvertible: false }), 'write')
})

/** The three runners over an in-memory transport, Tables on; every admitted call enters `contextIn`. */
const connect = async (contextIn: McpConnection['contextIn']) => {
  const server = buildNessieMcpServer({ teams: [], tablesEnabled: true, contextIn })
  const client = new Client({ name: 'table-runners', version: '1' })
  const [caller, service] = InMemoryTransport.createLinkedPair()
  await server.connect(service)
  await client.connect(caller)
  const run = async (runner: 'read' | 'write' | 'delete', name: string, args: Record<string, unknown>) => {
    const result = await client.callTool({ name: `nessie_tool_run_${runner}`, arguments: { name, arguments: args } })
    return { isError: result.isError === true, payload: JSON.parse((result.content as { text: string }[])[0]!.text) }
  }
  return { run, close: async () => { await client.close(); await server.close() } }
}

test('MC-V1: a table write is admitted on the runner its mode or action needs, and the other runner names it', async (t) => {
  let entered = 0
  // No team database: a call its runner admits reaches the tool, which answers that Tables are off.
  const { run, close } = await connect(async () => {
    entered++
    return { context: { scopes: ['documents_read', 'documents_write'], teamData: null } as unknown as McpToolContext }
  })
  t.after(close)
  const cases: [string, Record<string, unknown>, 'write' | 'delete'][] = [
    ...Object.entries(RUNNER_OF).flatMap(([name, { key, runners }]) =>
      Object.entries(runners).map(([value, runner]) => [name, { table: 't', [key]: value }, runner] as const)),
    ['nessie_table_alter', { table: 't', action: 'update_column', emptyUnconvertible: true }, 'delete'],
  ]
  for (const [name, args, runner] of cases) {
    const label = `${name} ${JSON.stringify(args)}`
    const admitted = { isError: true, payload: { error: 'Tables are not available on this deployment.' } }
    assert.deepEqual(await run(runner, name, args), admitted, `${label} on the ${runner} runner`)
    const other = runner === 'write' ? 'delete' : 'write'
    assert.deepEqual(await run(other, name, args), {
      isError: true,
      payload: { code: 'MCP_TOOL_EFFECT_MISMATCH', name, effect: runner, runner: `nessie_tool_run_${runner}`,
        error: `Use nessie_tool_run_${runner} for ${name}.` },
    }, `${label} on the ${other} runner`)
  }
  // Only a call on the right runner enters a team; a refused one does no work.
  assert.equal(entered, cases.length)
})

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

/** A real team database with the paired person's context in it, dropped when the test ends. */
const teamDatabase = async (t: TestContext) => {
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
  return { prisma, teamData, teamId: team.id, userId: user.id, published, context }
}

runDatabaseTest('a paired person creates a table, writes rows and queries them, through the mirrors', async (t) => {
  const { prisma, teamData, teamId, userId, published, context } = await teamDatabase(t)

  const created = await tool('nessie_table_create').run(context, { name: 'Hospody', description: 'Jedna na řádek.',
    columns: [{ name: 'Název', key: 'nazev', kind: 'text' }, { name: 'Místa', key: 'mista', kind: 'integer' }] })
  assert.equal((created as { table: { key: string; createdBy: string } }).table.key, 'hospody')
  assert.equal((created as { table: { createdBy: string } }).table.createdBy, `user:${userId}`,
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
  const shared = await runTableTool({ teamData, prisma }, await tableViewerFor(prisma, context.actorContext, teamId),
    parseTableToolCall('table_describe', { table: 'hospody' }), { answerLimit: null, timeZone: TABLE_TOOL_TIME_ZONE })
  assert.deepEqual(described, shared.result)

  const refused = await tool('nessie_table_describe').run(context, { table: 'neni_tu' })
  assert.equal((refused as { code: string }).code, 'not_available')
})

runDatabaseTest('MC-V1: through the runners, insert, update and upsert are writes and delete is a delete', async (t) => {
  const { context } = await teamDatabase(t)
  const { run, close } = await connect(async () => ({ context }))
  t.after(close)
  const write = (args: Record<string, unknown>) => run('write', 'nessie_table_rows_write', args)
  const tableCreated = await run('write', 'nessie_table_create', { name: 'Objednávky', description: 'Jedna za objednávku.',
    columns: [{ name: 'Číslo', key: 'cislo', kind: 'text', unique: true }, { name: 'Částka', key: 'castka', kind: 'integer' }] })
  assert.equal(tableCreated.isError, false, JSON.stringify(tableCreated.payload))
  const inserted = await write({ table: 'objednavky', mode: 'insert',
    rows: [{ values: { cislo: '1', castka: 10 } }, { values: { cislo: '2', castka: 20 } }] })
  assert.equal(inserted.payload.accepted, 2, 'insert on the write runner')
  const upserted = await write({ table: 'objednavky', mode: 'upsert', on: 'cislo',
    rows: [{ values: { cislo: '1', castka: 11 } }, { values: { cislo: '3', castka: 30 } }] })
  assert.equal(upserted.payload.accepted, 2, 'upsert on the write runner')
  const read = async () => {
    const page = await run('read', 'nessie_table_query',
      { query: { version: '0', mode: 'records', from: 'objednavky', take: 10 } })
    assert.equal(page.isError, false, JSON.stringify(page.payload))
    return (page.payload.rows as { id: string; values: { cislo: string; castka: number } }[])
      .sort((left, right) => left.values.cislo.localeCompare(right.values.cislo))
  }
  const before = await read()
  assert.deepEqual(before.map((row) => row.values), [{ cislo: '1', castka: 11 }, { cislo: '2', castka: 20 }, { cislo: '3', castka: 30 }])
  const updated = await write({ table: 'objednavky', mode: 'update', rows: [{ id: before[1]!.id, values: { castka: 22 } }] })
  assert.equal(updated.payload.accepted, 1, 'update on the write runner')
  const deleted = await run('delete', 'nessie_table_rows_write', { table: 'objednavky', mode: 'delete', ids: [before[2]!.id] })
  assert.equal(deleted.isError, false, JSON.stringify(deleted.payload))
  assert.equal(deleted.payload.accepted, 1, 'delete on the delete runner')
  assert.deepEqual((await read()).map((row) => row.values), [{ cislo: '1', castka: 11 }, { cislo: '2', castka: 22 }])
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

test('nessie_table_create description names every column kind and text format', () => {
  const create = tool('nessie_table_create')
  for (const kind of TABLE_COLUMN_KINDS) {
    assert.match(create.description, new RegExp(`\\b${kind}\\b`), `missing column kind ${kind}`)
  }
  for (const format of TABLE_TEXT_FORMATS) {
    assert.match(create.description, new RegExp(`\\b${format}\\b`), `missing text format ${format}`)
  }
})
