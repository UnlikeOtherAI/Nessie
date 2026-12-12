import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { TABLE_FIXED_LIMITS, type TableToolCall, type TableToolId } from '@nessie/schemas'

import { isTeamDataRefusal } from '../src/index.js'
import {
  TABLE_TOOL_TIME_ZONE, parseTableToolCall, planTableTool, runTableTool, tableToolRefusals,
  type TableQueryAnswerLimit,
} from '../src/tools/index.js'
import { dbTest, fakeViewer, tablesFixture } from './tables-fixture.js'

// The one implementation behind the `table_*` builtins and their MCP mirrors,
// each tool once against a real team database: what it answers, which
// audiences it shows, what it announces and what card it asks for.
// docs/plans/2026-11-17-team-databases/access-and-agents.md → "Agent tools"

const AGENT_LIMIT = { maxRows: TABLE_FIXED_LIMITS.agentMaxRows, maxCells: TABLE_FIXED_LIMITS.agentMaxCells }

const records = (extra: Record<string, unknown> = {}) => ({ version: '0', mode: 'records', from: 'hospody',
  take: 2, ...extra })

dbTest('each table tool runs once against a real team database', async (t) => {
  const world = await tablesFixture(t)
  const agent = { kind: 'agent' as const, agentId: randomUUID(), runId: randomUUID() }
  const viewer = fakeViewer(world.base, { actor: agent })
  const run = async (tool: TableToolId, args: unknown, limit: TableQueryAnswerLimit = AGENT_LIMIT) => {
    const call: TableToolCall = parseTableToolCall(tool, args)
    const plan = await planTableTool(world.deps, viewer, call)
    const outcome = await runTableTool(world.deps, viewer, call, { answerLimit: limit, timeZone: TABLE_TOOL_TIME_ZONE })
    return { plan, outcome }
  }
  const team = { scopeType: 'team', scopeId: world.team.id }

  const empty = await run('table_list', {})
  assert.equal(empty.outcome.result.database, 'none', 'a team that never made a table has none, and no database')
  assert.deepEqual(empty.outcome.reads, [])

  const created = await run('table_create', { name: 'Hospody', description: 'Jedna hospoda na řádek.', columns: [
    { name: 'Název', key: 'nazev', kind: 'text', description: 'Jak se hospoda jmenuje.' },
    { name: 'Město', key: 'mesto', kind: 'text' },
    { name: 'Místa', key: 'mista', kind: 'integer' },
  ] })
  assert.deepEqual(created.plan.publishesTo, team, 'a table with no project publishes to the whole team')
  const tableId = created.outcome.card?.ref.tableId
  assert.ok(tableId)
  assert.deepEqual(created.outcome.card, { ref: { tableId }, table: 'Hospody' })
  assert.deepEqual(created.outcome.reads, [team])
  assert.equal(created.outcome.changed?.tableId, tableId)

  const described = await run('table_describe', { table: 'hospody' })
  assert.deepEqual((described.outcome.result.columns as { key: string }[]).map((column) => column.key),
    ['nazev', 'mesto', 'mista'])
  assert.deepEqual(described.outcome.reads, [team])

  const written = await run('table_rows_write', { table: 'hospody', mode: 'insert', rows: [
    { values: { nazev: 'U Kocoura', mesto: 'Praha', mista: 40 } },
    { values: { nazev: 'Zum Löwen', mesto: 'München', mista: 120 } },
    { values: { nazev: 'El Gato', mesto: 'Sevilla', mista: 25 } },
  ] })
  assert.equal(written.outcome.result.accepted, 3)
  assert.deepEqual(written.plan.publishesTo, team)
  assert.ok(written.outcome.changed && written.outcome.changed.seq > created.outcome.changed!.seq)

  const page = await run('table_query', { query: records() })
  assert.equal(page.outcome.result.total, 3, 'the answer carries how many rows matched')
  assert.equal(typeof page.outcome.result.cursor, 'string', 'and a cursor for the next page')
  assert.deepEqual(page.outcome.reads, [team])
  assert.equal(page.outcome.changed, null)

  // Refused with a take that fits, never truncated.
  await assert.rejects(run('table_query', { query: records({ take: 201 }) }), (error: unknown) => {
    const [refusal] = tableToolRefusals(error) ?? []
    assert.equal(refusal?.path, '/query/take')
    assert.deepEqual(refusal?.alternatives, ['take: 200'])
    return true
  })
  await assert.rejects(run('table_query', { query: records({ take: 5 }) }, { maxRows: 200, maxCells: 10 }),
    (error: unknown) => {
      const [refusal] = tableToolRefusals(error) ?? []
      assert.equal(refusal?.count, 15, '5 rows of 3 columns')
      assert.deepEqual(refusal?.alternatives, ['take: 3'])
      return true
    })
  const selected = await run('table_query', { query: records({ take: 5, select: ['nazev', 'mesto'] }) },
    { maxRows: 200, maxCells: 10 })
  assert.equal((selected.outcome.result.rows as unknown[]).length, 3, 'naming fewer columns fits the limit')
  // A paired program's own limit is the query's: up to 1,000 rows.
  await run('table_query', { query: records({ take: 1_000 }) }, null)

  const altered = await run('table_alter', { table: 'hospody', action: 'add_column',
    column: { name: 'Zkontrolováno', key: 'zkontrolovano', kind: 'boolean' } })
  assert.equal((altered.outcome.result.column as { key: string }).key, 'zkontrolovano')
  await run('table_alter', { table: 'hospody', action: 'update_column', column: 'zkontrolovano',
    name: 'Ověřeno', description: 'Jestli jsme hospodu ověřili.' })
  const removed = await run('table_alter', { table: 'hospody', action: 'remove_column', column: 'zkontrolovano' })
  assert.ok(removed.outcome.changed)
  const restored = await run('table_alter', { table: 'hospody', action: 'restore_column', column: 'zkontrolovano' })
  assert.equal((restored.outcome.result.column as { removedAt: string | null }).removedAt, null)
  await run('table_alter', { table: 'hospody', action: 'update_table', description: 'Hospody, které obvoláme.' })
  await run('table_alter', { table: 'hospody', action: 'delete_table' })
  await assert.rejects(run('table_describe', { table: 'hospody' }), (error) => isTeamDataRefusal(error, 'not_available'))
  const back = await run('table_alter', { table: 'hospody', action: 'restore_table' })
  assert.deepEqual(back.plan.publishesTo, team, 'a table in the bin is found by its key to restore it')

  const saved = await run('table_view_save', { table: 'hospody', name: 'Velké hospody',
    query: records({ take: 50, where: { kind: 'predicate', field: 'mista', op: 'gte', value: 40 } }) })
  const view = saved.outcome.result.view as { id: string; name: string }
  assert.deepEqual(saved.outcome.card, { ref: { tableId, viewId: view.id }, table: 'Hospody', view: 'Velké hospody' })
  assert.equal(saved.outcome.changed, null, 'a view writes no history, so it announces nothing')
  const replaced = await run('table_view_save', { table: 'hospody', name: 'Hospody nad 40 míst', viewId: view.id,
    query: records({ take: 50 }) })
  assert.equal((replaced.outcome.result.view as { id: string }).id, view.id)

  const listed = await run('table_list', {})
  assert.deepEqual((listed.outcome.result.tables as { key: string; visibleTo: unknown }[]),
    [{ key: 'hospody', name: 'Hospody', description: 'Hospody, které obvoláme.', rows: 3, columns: 4,
      visibleTo: 'team' }])
})

dbTest('a project’s table publishes to its project, and a filter into it is a read of it', async (t) => {
  const world = await tablesFixture(t)
  const projectId = randomUUID()
  const member = fakeViewer(world.base, { actor: { kind: 'agent', agentId: randomUUID(), runId: null },
    reads: [projectId] })
  const plan = (args: unknown, tool: TableToolId, viewer = member) =>
    planTableTool(world.deps, viewer, parseTableToolCall(tool, args))
  const options = { answerLimit: AGENT_LIMIT, timeZone: TABLE_TOOL_TIME_ZONE }
  const create = (args: unknown) => runTableTool(world.deps, member, parseTableToolCall('table_create', args), options)
  const bids = { name: 'Nabídky', projectId, columns: [{ name: 'E-mail', key: 'email', kind: 'text' }] }
  assert.deepEqual(await plan(bids, 'table_create'), { publishesTo: { scopeType: 'project', scopeId: projectId },
    reads: [] })
  const made = await create(bids)
  assert.deepEqual(made.card?.ref, { tableId: made.card?.ref.tableId, projectId })
  assert.deepEqual(made.reads, [{ scopeType: 'project', scopeId: projectId }])
  await create({ name: 'Kontakty', columns: [{ name: 'E-mail', key: 'email', kind: 'text' }] })

  const projectList = parseTableToolCall('table_list', { projectId })
  const projectTables = await runTableTool(world.deps, member, projectList, options)
  assert.deepEqual((projectTables.result.tables as { key: string }[]).map(table => table.key), ['nabidky'])
  assert.deepEqual(projectTables.reads, made.reads)
  const filtered = await plan({ query: { version: '0', mode: 'records', from: 'kontakty', take: 10,
    where: { kind: 'predicate', field: 'email', op: 'notInTable', table: 'nabidky', column: 'email' } } },
  'table_query')
  assert.deepEqual(filtered.reads, [{ scopeType: 'project', scopeId: projectId }])
  assert.equal(filtered.publishesTo, null, 'a query writes nothing')

  // Somebody who does not read the project does not find its table at all.
  const outsider = fakeViewer(world.base, { actor: { kind: 'agent', agentId: randomUUID(), runId: null } })
  assert.deepEqual((await runTableTool(world.deps, outsider, projectList, options)).result.tables, [])
  await assert.rejects(plan({ table: 'nabidky', mode: 'delete', ids: ['x'] }, 'table_rows_write', outsider),
    (error) => isTeamDataRefusal(error, 'not_available'))
  // And an agent never makes a project's table the whole team's: no action takes it.
  assert.equal(tableToolRefusals((() => {
    try { parseTableToolCall('table_alter', { table: 'nabidky', action: 'update_table', projectId: null }) }
    catch (error) { return error }
    return null
  })())?.[0]?.code, 'invalid_document')
})
