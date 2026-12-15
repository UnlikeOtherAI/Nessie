import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import test, { type TestContext } from 'node:test'

import Fastify from 'fastify'
import { PrismaClient } from '@prisma/client'
import { DEFAULT_TEAM_DATA_CONFIG } from '@nessie/config'
import { parseOrganizationId, parseProjectId, parseTeamId, type AuthorizedActionContext } from '@nessie/schemas'
import { canModifyProject } from '@nessie/team-admin'
import {
  createTeamDataConnections, dropTeamDatabase, resolveTableViewerForUser, resolveTeamDataSettings, runImportJob,
} from '@nessie/team-data'

import { registerTableTransferRoutes } from '../src/routes/tables/transfer.js'
import { tableImportSource, type TableImportSourceDeps } from '../src/services/tables/import-source.js'

// The import and export routes against a real database: an upload and a
// Documents file the person may read, a document they may not read answered
// as missing, a start checked against the file again, progress, and export.
// docs/plans/2026-11-17-team-databases/access-and-agents.md → "API"

const dbTest = process.env.DATABASE_URL ? test : test.skip
const ORIGIN = 'https://admin.tables.test'

const fixture = async (t: TestContext) => {
  const prisma = new PrismaClient()
  const org = await prisma.organization.create({ data: { name: `Tables routes ${randomUUID()}` } })
  const project = await prisma.project.create({ data: { organizationId: org.id, name: 'Tables routes' } })
  const team = await prisma.team.create({ data: { projectId: project.id, name: 'Tables routes' } })
  const [reader, outsider] = await Promise.all([1, 2].map((n) => prisma.user.create({
    data: { email: `tables-${n}-${randomUUID()}@tables.test`, displayName: `Person ${n}` } })))
  const database = { url: process.env.DATABASE_URL!, poolMax: 10, poolMin: 0, slowQueryMs: 0 }
  const config = { database, teamData: DEFAULT_TEAM_DATA_CONFIG }
  const resolved = resolveTeamDataSettings(config)
  const teamData = createTeamDataConnections({ config, prisma, encryptionKeyRing: 'tables-routes-ring-not-a-secret-0123',
    settings: { ...resolved, limits: { ...resolved.limits, maxRows: 5 } } })
  const bytes = new Map<string, Buffer>()
  const fileService: TableImportSourceDeps['fileService'] = { openStream: async (id) => {
    const attachment = await prisma.attachment.findFirst({ where: { id, organizationId: org.id } })
    const body = bytes.get(id)
    return attachment && body ? { attachment, stream: Readable.from([body]) } : null
  } }
  const scopes = [{ scopeType: 'organization', scopeId: org.id }, { scopeType: 'team', scopeId: team.id },
    { scopeType: 'project', scopeId: project.id }]
  const source: TableImportSourceDeps = { prisma, fileService, knowledgeAccessFor: async (actor) => {
    const projects = actor.actor.actorId === reader!.id ? [project.id] : []
    return { prisma, organizationId: org.id, actorType: 'user', disclosureViewer: { kind: 'user',
      userId: actor.actor.actorId, scopes: projects.length ? scopes : [] } as never,
    viewer: { baseEntitled: true, bypass: false, organizationRole: 'member', uoaMembershipVerified: true,
      userId: actor.actor.actorId, projectIds: new Set(projects), visibleAgentIds: new Set(),
      team: { teamId: team.id, projectIds: new Set(projects), agentIds: new Set() } } as never }
  } }
  let current: AuthorizedActionContext | null = null
  const actorFor = (userId: string, teamId: string | null = team.id) => ({
    actor: { actorType: 'user', actorId: userId, roles: ['member'] },
    tenant: { organizationId: parseOrganizationId(org.id), projectId: parseProjectId(project.id),
      ...(teamId ? { teamId: parseTeamId(teamId) } : {}) },
    actionContext: { requestId: `tables-${randomUUID()}`, ...(teamId ? { teamId: parseTeamId(teamId) } : {}) },
  }) as unknown as AuthorizedActionContext
  const app = Fastify()
  registerTableTransferRoutes(app, {
    prisma, teamData, fileService,
    requireActorContext: () => current,
    requireUserActor: () => true,
    parseHeaderValue: (value: unknown) => typeof value === 'string' ? value : undefined,
    allowedCorsOrigins: new Set([ORIGIN]),
    config: { mode: 'hosted' },
    isJsonContentType: () => true,
  } as never, { source })
  t.after(async () => {
    await app.close()
    await teamData.close()
    await dropTeamDatabase(teamData, team.id)
    await prisma.$executeRaw`DELETE FROM queue_jobs WHERE topic IN ('team-data.import','team-data.import.authorized') AND payload->>'teamId' = ${team.id}`
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.user.deleteMany({ where: { id: { in: [reader!.id, outsider!.id] } } })
    await prisma.$disconnect()
  })
  const upload = async (text: string, uploaderId: string, filename = 'venues.csv') => {
    const attachment = await prisma.attachment.create({ data: { organizationId: org.id, filename, kind: 'file',
      mime: 'text/csv', storageKey: `tables-${randomUUID()}`, sizeBytes: text.length, uploaderId } })
    bytes.set(attachment.id, Buffer.from(text))
    return attachment.id
  }
  const document = async (text: string) => {
    const space = await prisma.knowledgeSpace.create({ data: { name: 'Lists', organizationId: org.id,
      projectId: project.id, teamId: team.id, visibility: 'project', createdBy: reader!.id } })
    const page = await prisma.knowledgePage.create({ data: { spaceId: space.id, organizationId: org.id,
      projectId: project.id, teamId: team.id, title: 'Venue list', kind: 'file', createdBy: reader!.id } })
    const attachmentId = await upload(text, reader!.id, 'venue-list.csv')
    await prisma.knowledgePageVersion.create({ data: { pageId: page.id, versionNumber: 1, attachmentId,
      authorType: 'user', authorId: reader!.id } })
    return page.id
  }
  const call = (as: AuthorizedActionContext | null, method: 'GET' | 'POST', url: string, body?: unknown,
    origin: string | null = ORIGIN) => {
    current = as
    return app.inject({ method, url, ...(body === undefined ? {} : { payload: body as object }),
      headers: origin ? { origin } : {} })
  }
  const runJob = async (importId: string, attachmentId: string) => {
    const viewer = await resolveTableViewerForUser(prisma, { organizationId: org.id, teamId: team.id,
      userId: reader!.id }, { canModifyProject })
    const reference = { kind: 'attachment' as const, id: attachmentId, name: 'venues.csv', format: 'csv' as const,
      attachmentId, versionId: null }
    return runImportJob({ teamData, prisma }, viewer, { importId,
      openSource: async () => tableImportSource(fileService, org.id, reference) })
  }
  return { prisma, team, reader: reader!, outsider: outsider!, actorFor, upload, document, call, runJob }
}

const CSV = 'Name,Seats\nHall,120\nBarn,80\n'

dbTest('preview reads an upload or a document and creates no database', async (t) => {
  const f = await fixture(t)
  const reader = f.actorFor(f.reader.id)
  const preview = await f.call(reader, 'POST', '/api/v1/tables/imports/preview', { attachmentId: await f.upload(CSV,
    f.reader.id) })
  assert.equal(preview.statusCode, 200, preview.body)
  const proposal = preview.json().data
  assert.deepEqual(proposal.columns.map((column: { key: string; kind: string }) => [column.key, column.kind]),
    [['name', 'text'], ['seats', 'integer']])
  assert.equal(proposal.rowCount, 2)
  const page = await f.call(reader, 'POST', '/api/v1/tables/imports/preview', { pageId: await f.document(CSV) })
  assert.equal(page.statusCode, 200, page.body)
  assert.equal(page.json().data.source.kind, 'page')
  assert.equal(await f.prisma.teamDatabase.count({ where: { teamId: f.team.id } }), 0)
})

dbTest('a document or an upload the person may not read answers as missing', async (t) => {
  const f = await fixture(t)
  const outsider = f.actorFor(f.outsider.id)
  const pageId = await f.document(CSV)
  const page = await f.call(outsider, 'POST', '/api/v1/tables/imports/preview', { pageId })
  assert.equal(page.statusCode, 404)
  assert.equal(page.json().error.code, 'not_available')
  const upload = await f.call(outsider, 'POST', '/api/v1/tables/imports/preview', {
    attachmentId: await f.upload(CSV, f.reader.id) })
  assert.equal(upload.statusCode, 404)
  const unknown = await f.call(outsider, 'POST', '/api/v1/tables/imports/preview', { pageId: randomUUID() })
  assert.equal(unknown.statusCode, 404)
  const noTeam = await f.call(f.actorFor(f.reader.id, null), 'POST', '/api/v1/tables/imports/preview', { pageId })
  assert.equal(noTeam.statusCode, 404)
})

dbTest('start checks the file again, imports, reports progress, and the table exports', async (t) => {
  const f = await fixture(t)
  const reader = f.actorFor(f.reader.id)
  const attachmentId = await f.upload(CSV, f.reader.id)
  const mapping = [{ source: 0, heading: 'Name', column: { name: 'Name', kind: 'text' } },
    { source: 1, heading: 'Seats', column: { name: 'Seats', kind: 'integer' } }]
  const body = { source: { attachmentId }, mapping, name: 'Venues' }
  const noOrigin = await f.call(reader, 'POST', '/api/v1/tables/imports', body, null)
  assert.equal(noOrigin.statusCode, 403)
  const wrong = await f.call(reader, 'POST', '/api/v1/tables/imports', { ...body,
    mapping: [{ ...mapping[0], heading: 'Title' }] })
  assert.equal(wrong.statusCode, 400)
  assert.equal(wrong.json().error.code, 'unknown_column')
  assert.equal(wrong.json().error.details.path, '/mapping/0/heading')
  const big = await f.call(reader, 'POST', '/api/v1/tables/imports', { ...body,
    source: { attachmentId: await f.upload(`Name\n${'x\n'.repeat(6)}`, f.reader.id) }, mapping: [mapping[0]] })
  assert.equal(big.statusCode, 422)
  assert.equal(big.json().error.details.count, 6)
  const started = await f.call(reader, 'POST', '/api/v1/tables/imports', body)
  assert.equal(started.statusCode, 202, started.body)
  const queued = started.json().data
  assert.equal(queued.state, 'queued')
  await f.runJob(queued.id, attachmentId)
  const done = await f.call(reader, 'GET', `/api/v1/tables/imports/${queued.id}`)
  assert.equal(done.statusCode, 200)
  assert.deepEqual([done.json().data.state, done.json().data.rowsDone], ['done', 2])
  const missing = await f.call(reader, 'GET', `/api/v1/tables/imports/${randomUUID()}`)
  assert.equal(missing.statusCode, 404)
  const exported = await f.call(reader, 'POST', `/api/v1/tables/${queued.tableId}/export`, { format: 'csv' })
  assert.equal(exported.statusCode, 200)
  assert.equal(exported.headers['content-type'], 'text/csv; charset=utf-8')
  assert.match(String(exported.headers['content-disposition']), /filename\*=UTF-8''Venues\.csv/)
  assert.equal(exported.body, '﻿Name,Seats\r\nHall,120\r\nBarn,80\r\n')
  const badQuery = await f.call(reader, 'POST', `/api/v1/tables/${queued.tableId}/export`, { format: 'csv',
    query: { version: '0', mode: 'records', from: 'venues', take: 1, select: ['colour'] } })
  assert.equal(badQuery.statusCode, 400)
  assert.equal(badQuery.json().error.code, 'unknown_field')
  const noTable = await f.call(reader, 'POST', '/api/v1/tables/missing/export', { format: 'xlsx' })
  assert.equal(noTable.statusCode, 404)
})
