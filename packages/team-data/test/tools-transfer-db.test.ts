import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { text } from 'node:stream/consumers'

import { TABLE_FIXED_LIMITS, TeamDataImportJobPayloadSchema, type TableToolId } from '@nessie/schemas'

import { createTable, readTableHistory, runImportJob, writeRows, type TableImportSource } from '../src/index.js'
import {
  TABLE_TOOL_TIME_ZONE, parseTableToolCall, planTableTool, runTableTool, unattendedAgentTableViewer,
} from '../src/tools/index.js'
import { csvSource } from './support/import-source.js'
import { cleanQueue } from './support/imports.js'
import { dbTest, tablesFixture, type TablesFixture } from './tables-fixture.js'

// `table_import` and `table_export` through the one implementation, against a
// real team database: an agent's import from preview to its job, what each
// call shows and where it publishes, and an export without the page limit.
// docs/plans/2026-11-17-team-databases/access-and-agents.md → "Agent tools"

const AGENT_LIMIT = { maxRows: TABLE_FIXED_LIMITS.agentMaxRows, maxCells: TABLE_FIXED_LIMITS.agentMaxCells }
const HOSPODY = [['Název', 'Město', 'Místa'], ['U Kocoura', 'Praha', '40'], ['Zum Löwen', 'München', '120'],
  ['El Gato', 'Sevilla', '25']]

const agentOf = (f: TablesFixture, roomProjectId: string | null = null) => {
  const agentId = randomUUID()
  const runId = randomUUID()
  return { agentId, runId, roomProjectId,
    viewer: unattendedAgentTableViewer({ ...f.base, agentId, runId, roomProjectId }) }
}

const call = async (f: TablesFixture, agent: ReturnType<typeof agentOf>, tool: TableToolId, args: unknown,
  source: TableImportSource) => {
  const parsed = parseTableToolCall(tool, args)
  const plan = await planTableTool(f.deps, agent.viewer, parsed)
  const outcome = await runTableTool(f.deps, agent.viewer, parsed, { answerLimit: AGENT_LIMIT,
    timeZone: TABLE_TOOL_TIME_ZONE, transfer: { importSource: async () => source,
      roomProjectId: agent.roomProjectId } })
  return { plan, outcome }
}

/** The job the start queued, as the worker would read it off the queue. */
const queuedPayload = async (f: TablesFixture, importId: string) => {
  const rows = await f.prisma.$queryRaw<{ payload: unknown }[]>`SELECT payload FROM queue_jobs
    WHERE topic IN ('team-data.import','team-data.import.authorized') AND payload->>'importId' = ${importId}`
  assert.equal(rows.length, 1)
  return TeamDataImportJobPayloadSchema.parse(rows[0]!.payload)
}

dbTest('an agent previews, starts and follows an import, and its job runs as the agent', async (t) => {
  const f = await tablesFixture(t)
  cleanQueue(t, f)
  const agent = agentOf(f)
  const file = csvSource(HOSPODY)
  const source = { attachmentId: file.reference.attachmentId }
  const team = { scopeType: 'team', scopeId: f.team.id }

  const preview = await call(f, agent, 'table_import', { source }, file)
  assert.equal(preview.plan.publishesTo, null, 'a preview writes nothing')
  assert.deepEqual(preview.outcome.reads, [], 'what the file shows is stamped by whoever opened it')
  const proposal = preview.outcome.result.proposal as { columns: { key: string; kind: string }[]; rowCount: number }
  assert.deepEqual(proposal.columns.map((column) => [column.key, column.kind]),
    [['nazev', 'text'], ['mesto', 'text'], ['mista', 'integer']])
  assert.equal(await f.prisma.teamDatabase.count({ where: { teamId: f.team.id } }), 0, 'and creates no database')

  const started = await call(f, agent, 'table_import', { source, start: true, name: 'Hospody' }, file)
  assert.deepEqual(started.plan.publishesTo, team, 'a new table is the whole team\'s')
  const queued = started.outcome.result.import as { id: string; state: string; tableId: string }
  assert.equal(queued.state, 'queued')
  assert.deepEqual(started.outcome.reads, [team])
  assert.deepEqual(started.outcome.card, { ref: { tableId: queued.tableId }, table: 'Hospody' })

  const payload = await queuedPayload(f, queued.id)
  assert.deepEqual(payload.actor, { kind: 'agent', agentId: agent.agentId, runId: agent.runId, roomProjectId: null })
  const jobViewer = unattendedAgentTableViewer({ organizationId: payload.organizationId, teamId: payload.teamId,
    agentId: agent.agentId, runId: agent.runId, roomProjectId: null })
  const done = await runImportJob(f.deps, jobViewer, { importId: queued.id, openSource: async () => file })
  assert.deepEqual([done?.state, done?.rowsDone, done?.rowsSkipped], ['done', 3, 0])
  const history = await readTableHistory(f.deps, agent.viewer, queued.tableId)
  assert.ok(history.entries.some((entry) => entry.kind === 'import' && entry.actor === `agent:${agent.agentId}`
    && entry.runId === agent.runId), 'the rows are recorded as the agent\'s, with its run')

  const followed = await call(f, agent, 'table_import', { importId: queued.id }, file)
  assert.equal((followed.outcome.result.import as { state: string }).state, 'done')
  assert.deepEqual(followed.outcome.reads, [team])
})

dbTest('an agent\'s import into a project\'s table reaches it only from a room in that project', async (t) => {
  const f = await tablesFixture(t)
  cleanQueue(t, f)
  const projectId = randomUUID()
  await createTable(f.deps, unattendedAgentTableViewer({ ...f.base, agentId: randomUUID(), runId: null,
    roomProjectId: projectId }), { name: 'Nabídky', projectId, columns: [{ name: 'Název', key: 'nazev', kind: 'text' }] })
  const file = csvSource([['Název'], ['Hala'], ['Stodola']])
  const args = { source: { attachmentId: file.reference.attachmentId }, start: true, intoTable: 'nabidky' }
  const inRoom = agentOf(f, projectId)
  const started = await call(f, inRoom, 'table_import', args, file)
  assert.deepEqual(started.plan.publishesTo, { scopeType: 'project', scopeId: projectId })
  assert.deepEqual(started.outcome.card?.ref, { tableId: started.outcome.card?.ref.tableId, projectId })
  const importId = (started.outcome.result.import as { id: string }).id
  const payload = await queuedPayload(f, importId)
  assert.equal(payload.actor.kind === 'agent' && payload.actor.roomProjectId, projectId)
  const viewerOf = (roomProjectId: string | null) => unattendedAgentTableViewer({ ...f.base,
    agentId: inRoom.agentId, runId: inRoom.runId, roomProjectId })
  const done = await runImportJob(f.deps, viewerOf(projectId), { importId, openSource: async () => file })
  assert.deepEqual([done?.state, done?.rowsDone], ['done', 2])
  // A job without the room's project cannot reach the table: the import fails and writes nothing.
  const second = (await call(f, inRoom, 'table_import', args, file)).outcome.result.import as { id: string }
  const outside = await runImportJob(f.deps, viewerOf(null), { importId: second.id, openSource: async () => file })
  assert.deepEqual([outside?.state, outside?.rowsDone, outside?.failure?.code], ['failed', 0, 'not_available'])
  // And an agent whose room is in no project does not find the table to import into.
  await assert.rejects(call(f, agentOf(f), 'table_import', args, file), /not available/u)
})

dbTest('an export writes every row a query matches, past the agent\'s page limit', async (t) => {
  const f = await tablesFixture(t)
  const agent = agentOf(f)
  await createTable(f.deps, agent.viewer, { name: 'Čísla', columns: [{ name: 'N', key: 'n', kind: 'integer' }] })
  for (let batch = 0; batch < 2; batch += 1) {
    await writeRows(f.deps, agent.viewer, { table: 'cisla', mode: 'insert',
      rows: Array.from({ length: 150 }, (_, index) => ({ values: { n: batch * 150 + index } })) })
  }
  const none = csvSource([])
  const all = await call(f, agent, 'table_export', { table: 'cisla', format: 'csv' }, none)
  assert.equal(all.plan.publishesTo, null, 'an export writes nothing to the table')
  assert.equal(all.outcome.file?.rows, 300, 'more rows than one agent call may read')
  assert.deepEqual(all.outcome.reads, [{ scopeType: 'team', scopeId: f.team.id }])
  assert.equal((await text(all.outcome.file!.body)).trim().split(/\r?\n/u).length, 301)
  const some = await call(f, agent, 'table_export', { table: 'cisla', format: 'xlsx', query: { version: '0',
    mode: 'records', from: 'cisla', take: 1, where: { kind: 'predicate', field: 'n', op: 'lt', value: 10 } } }, none)
  assert.equal(some.outcome.file?.rows, 10)
  assert.match(some.outcome.file?.filename ?? '', /\.xlsx$/u)
})
