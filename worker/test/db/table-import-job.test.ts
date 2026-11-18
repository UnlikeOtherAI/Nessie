import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import { DEFAULT_TEAM_DATA_CONFIG } from '@nessie/config'
import { openTableImportAttachment } from '@nessie/knowledge'
import { TeamDataImportJobPayloadSchema } from '@nessie/schemas'
import {
  createTeamDataConnections, dropTeamDatabase, getImport, readTableHistory, resolveTeamDataSettings, startImport,
  type TableImportSourceReference,
} from '@nessie/team-data'
import { unattendedAgentTableViewer } from '@nessie/team-data/tools'

import { executeTeamDataImportJob } from '../../src/control/team-data-import.js'

// An agent's import end to end through the worker's job: started by an agent
// with its run, queued with that actor, and run by `team-data.import` as the
// agent with an unattended run's reach, its rows recorded as the agent's.
// docs/plans/2026-11-17-team-databases/data-and-queries.md → "Import"

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('an agent\'s import runs through the worker\'s job as that agent and its run', async (t) => {
  const prisma = new PrismaClient()
  const org = await prisma.organization.create({ data: { name: `table-import-job ${randomUUID()}` } })
  const anchor = await prisma.project.create({ data: { name: 'Anchor', organizationId: org.id } })
  const team = await prisma.team.create({ data: { name: 'Hospody', projectId: anchor.id } })
  const config = { database: { url: process.env.DATABASE_URL!, poolMax: 10, poolMin: 0, slowQueryMs: 0 },
    teamData: DEFAULT_TEAM_DATA_CONFIG }
  const teamData = createTeamDataConnections({ config, prisma, encryptionKeyRing: 'worker-table-import-ring-0123456789',
    settings: { ...resolveTeamDataSettings(config), enabled: true } })
  t.after(async () => {
    await prisma.$executeRaw`DELETE FROM queue_jobs WHERE topic = 'team-data.import' AND payload->>'teamId' = ${team.id}`
    await teamData.close()
    await dropTeamDatabase(teamData, team.id)
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.$disconnect()
  })
  const csv = Buffer.from('Název,Místa\nU Kocoura,40\nZum Löwen,120\nEl Gato,25\n')
  const fileService = { openStream: async () => ({ stream: Readable.from([csv]) }) } as never
  const reference: TableImportSourceReference = { kind: 'attachment', id: randomUUID(), name: 'hospody.csv',
    format: 'csv', attachmentId: randomUUID(), versionId: null }
  const agentId = randomUUID()
  const runId = randomUUID()
  const viewer = unattendedAgentTableViewer({ organizationId: org.id, teamId: team.id, agentId, runId,
    roomProjectId: null })
  const deps = { teamData, prisma }
  const started = await startImport(deps, viewer, {
    source: { reference, ...openTableImportAttachment(fileService, org.id, reference) }, name: 'Hospody',
    mapping: [{ source: 0, heading: 'Název', column: { name: 'Název', key: 'nazev', kind: 'text' } },
      { source: 1, heading: 'Místa', column: { name: 'Místa', key: 'mista', kind: 'integer' } }],
  })
  const [job] = await prisma.$queryRaw<{ payload: unknown }[]>`SELECT payload FROM queue_jobs
    WHERE topic = 'team-data.import' AND payload->>'importId' = ${started.id}`
  const payload = TeamDataImportJobPayloadSchema.parse(job?.payload)
  assert.deepEqual(payload.actor, { kind: 'agent', agentId, runId, roomProjectId: null })

  await executeTeamDataImportJob({ prisma, fileService, teamData }, payload)
  const done = await getImport(deps, viewer, started.id)
  assert.deepEqual([done.state, done.rowsDone, done.rowsSkipped, done.failure], ['done', 3, 0, null])
  const history = await readTableHistory(deps, viewer, started.tableId)
  assert.ok(history.entries.some((entry) => entry.kind === 'import' && entry.actor === `agent:${agentId}`
    && entry.runId === runId))
})
