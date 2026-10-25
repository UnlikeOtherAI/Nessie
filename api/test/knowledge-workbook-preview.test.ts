import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { randomUUID } from 'node:crypto'
import { createEmptyWorkbook, exportXlsxBytes } from '@nessie/knowledge'
import { attributionFromActorContext, createFileService, getStorage } from '@nessie/runtime'
import { registerKnowledgeWorkbookPreviewRoutes } from '../src/routes/knowledge-workbook-preview.js'
import { seedKnowledgeCreation } from './support/knowledge-creation-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('original workbook preview gates exact versions and the selected team before opening bytes', async t => {
  const f = await seedKnowledgeCreation(t)
  const directory = await mkdtemp(join(tmpdir(), 'nessie-preview-api-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  await f.prisma.project.update({ where: { id: f.project.id }, data: { teamId: f.team.id } })
  const files = createFileService({ prisma: f.prisma,
    storage: getStorage({ provider: 'filesystem', localPath: directory }), maxUploadBytes: 1_000_000 })
  const workbook = createEmptyWorkbook()
  workbook.model.setUserInput(0, 1, 1, 'id')
  workbook.model.setUserInput(0, 1, 2, 'name')
  workbook.model.setUserInput(0, 2, 1, 'source-00123')
  workbook.model.setUserInput(0, 2, 2, 'Original business')
  const stored = await files.store({ organizationId: f.org.id, uploaderId: f.user.id,
    filename: 'source.xlsx', mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    body: Readable.from(exportXlsxBytes(workbook)), attribution: attributionFromActorContext(f.actor),
    scope: { projectId: f.project.id, teamId: f.team.id, spaceId: f.space.id } })
  const page = await f.provider.createPage({ organizationId: f.org.id, projectId: f.project.id,
    spaceId: f.space.id, title: 'source.xlsx', kind: 'file', attachmentId: stored.attachment.id,
    authorId: f.user.id, authorType: 'user', createdBy: f.user.id })
  let reads = 0
  registerKnowledgeWorkbookPreviewRoutes(f.app, { prisma: f.prisma, knowledgeProvider: f.provider,
    fileService: { ...files, openStream: async (...args: Parameters<typeof files.openStream>) => {
      reads++
      return files.openStream(...args)
    } }, requireActorContext: () => f.actor,
  } as unknown as Parameters<typeof registerKnowledgeWorkbookPreviewRoutes>[1])
  const url = `/api/knowledge-base/pages/${page.id}/versions/${page.latestVersion!.id}/workbook`
  const preview = await f.app.inject({ url: `${url}?sheet=Sheet1&firstRow=2&limit=1` })
  assert.equal(preview.statusCode, 200, preview.body)
  assert.deepEqual(preview.json().data.rows, [{ number: 2, cells: ['source-00123', 'Original business'] }])
  assert.equal(preview.headers['cache-control'], 'private, no-store')
  assert.equal(reads, 1)
  const unknown = await f.app.inject({ url: url.replace(page.latestVersion!.id, randomUUID()) })
  assert.equal(unknown.statusCode, 404)
  assert.equal(reads, 1)
  const privateScope = await f.prisma.knowledgePageVersionBasisScope.create({ data: {
    organizationId: f.org.id, versionId: page.latestVersion!.id, scopeType: 'user', scopeId: randomUUID(),
  } })
  assert.equal((await f.app.inject({ url })).statusCode, 404, 'a private exact version never opens its bytes')
  assert.equal(reads, 1)
  await f.prisma.knowledgePageVersionBasisScope.delete({ where: { id: privateScope.id } })
  f.actor.tenant.teamId = randomUUID()
  assert.equal((await f.app.inject({ url })).statusCode, 404)
  assert.equal(reads, 1)
  f.actor.tenant.teamId = f.team.id
  assert.equal((await f.app.inject({ url: `${url}?limit=101` })).statusCode, 400)
  assert.equal(reads, 1)
  await f.prisma.storageUsageEvent.deleteMany({ where: { organizationId: f.org.id } })
  await f.prisma.attachment.deleteMany({ where: { organizationId: f.org.id } })
  f.markSuccessful()
})
