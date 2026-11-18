import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import { DEFAULT_TEAM_DATA_CONFIG } from '@nessie/config'
import { TABLE_CHANGED_EVENT, parseOrganizationId, parseTeamId, type WsScope } from '@nessie/schemas'
import { createTeamDataConnections, dropTeamDatabase, resolveTeamDataSettings } from '@nessie/team-data'

import { createConsumedSourceSink } from '../../src/run/execute/disclosure-basis.js'
import { runTableBuiltin } from '../../src/run/pa-tools/table-tools.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'

// The `table_*` builtins through the worker's own handler, against a real team
// database: an unattended run in a project's room, what it stamps, what it
// announces, and the project tables it does and does not reach.
// docs/plans/2026-11-17-team-databases/access-and-agents.md → "An agent's run"

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('an unattended run writes and reads the team’s table and its room’s project’s only', async (t) => {
  const prisma = new PrismaClient()
  const org = await prisma.organization.create({ data: { name: `table-tools ${randomUUID()}` } })
  const anchor = await prisma.project.create({ data: { name: 'Anchor', organizationId: org.id } })
  const team = await prisma.team.create({ data: { name: 'Hospody', projectId: anchor.id } })
  const room = await prisma.project.create({ data: { name: 'Obvolávání', organizationId: org.id, teamId: team.id,
    visibility: 'protected' } })
  const elsewhere = await prisma.project.create({ data: { name: 'Jinde', organizationId: org.id, teamId: team.id,
    visibility: 'protected' } })
  const config = { database: { url: process.env.DATABASE_URL!, poolMax: 10, poolMin: 0, slowQueryMs: 0 },
    teamData: DEFAULT_TEAM_DATA_CONFIG }
  const teamData = createTeamDataConnections({ config, prisma, encryptionKeyRing: 'worker-table-tools-ring-not-a-secret-0123',
    settings: { ...resolveTeamDataSettings(config), enabled: true } })
  t.after(async () => {
    await teamData.close()
    await dropTeamDatabase(teamData, team.id)
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.$disconnect()
  })
  const published: Array<{ scopes: WsScope[]; event: string; data: unknown }> = []
  const agentId = randomUUID()
  const context = (projectId: string | null) => ({
    agentId, agentKind: 'shared', toolCallId: randomUUID(), prisma, teamData,
    consumedSources: createConsumedSourceSink(),
    realtimeTransport: { publishWs: async (scopes: WsScope[], input: { event: string; data: unknown }) => {
      published.push({ scopes, ...input })
    } },
    actorContext: { actor: { actorType: 'agent', actorId: agentId },
      tenant: { organizationId: parseOrganizationId(org.id), teamId: parseTeamId(team.id) },
      actionContext: { requestId: randomUUID(), agentId, purpose: 'schedule' } },
    channel: { id: randomUUID(), organizationId: parseOrganizationId(org.id), owningTeamId: team.id, projectId },
    run: { id: randomUUID(), interactive: false, threadId: randomUUID(), messageId: randomUUID() },
  }) as unknown as BuiltinToolRuntimeContext & { consumedSources: ReturnType<typeof createConsumedSourceSink> }

  const inRoom = context(room.id)
  await runTableBuiltin(inRoom, 'table_create', { name: 'Hospody', description: 'Jedna hospoda na řádek.',
    columns: [{ name: 'Název', key: 'nazev', kind: 'text' }] })
  await runTableBuiltin(inRoom, 'table_rows_write', { table: 'hospody', mode: 'insert',
    rows: [{ values: { nazev: 'U Kocoura' } }, { values: { nazev: 'Zum Löwen' } }] })
  const projectRun = context(room.id)
  await runTableBuiltin(projectRun, 'table_create', { name: 'Volané', projectId: room.id,
    columns: [{ name: 'Název', key: 'nazev', kind: 'text' }] })
  const changed = published.filter((entry) => entry.event === TABLE_CHANGED_EVENT)
  assert.equal(changed.length, 3, 'two creates and a write each announce a change')
  assert.deepEqual(changed[0]?.scopes, [{ kind: 'team', organizationId: org.id, teamId: team.id }])

  const answer = JSON.parse((await runTableBuiltin(inRoom, 'table_query', { query: { version: '0', mode: 'records',
    from: 'hospody', take: 1 } })).outputPreview) as { total: number; cursor?: string }
  assert.equal(answer.total, 2)
  assert.ok(answer.cursor)
  assert.deepEqual(inRoom.consumedSources.list(), [{ scopeType: 'team', scopeId: team.id }],
    'reading the team’s table stamps the team')
  assert.deepEqual(projectRun.consumedSources.list(), [{ scopeType: 'project', scopeId: room.id }],
    'a project’s table stamps its project')

  const listed = JSON.parse((await runTableBuiltin(context(null), 'table_list', {})).outputPreview) as
    { tables: { key: string }[] }
  assert.deepEqual(listed.tables.map((table) => table.key), ['hospody'], 'a room in no project sees no project’s table')
  await assert.rejects(runTableBuiltin(context(elsewhere.id), 'table_describe', { table: 'volane' }),
    /not_available/u)
  await assert.rejects(runTableBuiltin(context(room.id), 'table_query', { query: { version: '0', mode: 'records',
    from: 'hospody', take: 201 } }), /take: 200/u)

  // The run that read its project's table may not publish that into the team's table.
  await assert.rejects(runTableBuiltin(projectRun, 'table_rows_write', { table: 'hospody', mode: 'insert',
    rows: [{ values: { nazev: 'El Gato' } }] }), /not open to the whole team/u)
})
