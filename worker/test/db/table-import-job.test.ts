import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import { DEFAULT_TEAM_DATA_CONFIG } from '@nessie/config'
import { openTableImportAttachment } from '@nessie/knowledge'
import { AuthorizedActionContextSchema, MAILBOX_DELIVERY_PURPOSE, TeamDataImportJobPayloadSchema } from '@nessie/schemas'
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
    await prisma.$executeRaw`DELETE FROM queue_jobs WHERE topic IN ('team-data.import','team-data.import.authorized') AND payload->>'teamId' = ${team.id}`
    await teamData.close()
    await dropTeamDatabase(teamData, team.id)
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.$disconnect()
  })
  const csv = Buffer.from('Název,Místa\nU Kocoura,40\nZum Löwen,120\nEl Gato,25\n')
  const fileService = { openStream: async () => ({ stream: Readable.from([csv]) }) } as never
  const channel = await prisma.channel.create({ data: { organizationId: org.id, projectId: anchor.id,
    teamId: team.id, slug: randomUUID(), label: 'Import room' } })
  const { id: agentId } = await prisma.agent.create({ data: { name: 'Table agent', organizationId: org.id, teamId: team.id } })
  const thread = await prisma.thread.create({ data: { channelId: channel.id, agentId, title: 'Source file' } })
  const origin = AuthorizedActionContextSchema.parse({ actor: { actorType: 'agent', actorId: agentId },
    tenant: { organizationId: org.id, teamId: team.id }, actionContext: { requestId: randomUUID(),
      purpose: MAILBOX_DELIVERY_PURPOSE, machinePurpose: 'agent.mailbox_delivery' } })
  const { id: runId } = await prisma.run.create({ data: { agentId, threadId: thread.id, status: 'completed',
    authorityCapturePending: false, authorizationOrigin: origin } })
  const file = await prisma.attachment.create({ data: { organizationId: org.id, mime: 'text/csv', kind: 'file',
    filename: 'hospody.csv', sizeBytes: csv.length, storageKey: 'synthetic/' + randomUUID() } })
  await prisma.storageUsageEvent.create({ data: { organizationId: org.id, teamId: team.id, projectId: anchor.id,
    operation: 'store', occurredAt: new Date(), deltaBytes: csv.length, attachmentId: file.id, actorId: agentId, actorType: 'agent' } })
  const reference: TableImportSourceReference = { kind: 'attachment', id: file.id, name: 'hospody.csv',
    format: 'csv', attachmentId: file.id, versionId: null }
  const viewer = unattendedAgentTableViewer({ organizationId: org.id, teamId: team.id, agentId, runId,
    roomProjectId: anchor.id })
  const deps = { teamData, prisma }
  const started = await startImport(deps, viewer, {
    origin, roomProjectId: anchor.id, source: { reference, ...openTableImportAttachment(fileService, org.id, reference) }, name: 'Hospody',
    mapping: [{ source: 0, heading: 'Název', column: { name: 'Název', key: 'nazev', kind: 'text' } },
      { source: 1, heading: 'Místa', column: { name: 'Místa', key: 'mista', kind: 'integer' } }],
  })
  const [job] = await prisma.$queryRaw<{ payload: unknown }[]>`SELECT payload FROM queue_jobs
    WHERE topic IN ('team-data.import','team-data.import.authorized') AND payload->>'importId' = ${started.id}`
  const payload = TeamDataImportJobPayloadSchema.parse(job?.payload)
  assert.deepEqual(payload.actor, { kind: 'agent', agentId, runId, roomProjectId: anchor.id })

  await executeTeamDataImportJob({ prisma, fileService, teamData }, payload)
  const done = await getImport(deps, viewer, started.id)
  assert.deepEqual([done.state, done.rowsDone, done.rowsSkipped, done.failure], ['done', 3, 0, null])
  const history = await readTableHistory(deps, viewer, started.tableId)
  assert.ok(history.entries.some((entry) => entry.kind === 'import' && entry.actor === `agent:${agentId}`
    && entry.runId === runId))
})
