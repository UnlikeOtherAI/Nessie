import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { randomUUID } from 'node:crypto'
import { createEmptyWorkbook, exportXlsxBytes, readWorkbookPreview } from '@nessie/knowledge'
import { attributionFromActorContext, createFileService, getStorage } from '@nessie/runtime'
import { registerKnowledgeWorkbookProgressRoutes } from '../src/routes/knowledge-workbook-progress.js'
import { registerKnowledgeWorkbookPreviewRoutes } from '../src/routes/knowledge-workbook-preview.js'
import { seedKnowledgeCreation } from './support/knowledge-creation-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('original workbook preview gates exact versions and the selected team before opening bytes', async t => {
  const f = await seedKnowledgeCreation(t)
  const directory = await mkdtemp(join(tmpdir(), 'nessie-preview-api-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  await f.prisma.project.update({ where: { id: f.project.id }, data: { teamId: f.team.id } })
  await f.prisma.teamMember.create({ data: { teamId: f.team.id, userId: f.user.id } })
  await f.prisma.policyRule.create({ data: { organizationId: f.org.id, scope: 'organization', scopeId: f.org.id,
    resourceType: 'knowledge_page', action: 'read', effect: 'allow', createdBy: f.user.id,
    bindings: { create: { actorType: 'user', actorId: f.user.id } } } })
  const files = createFileService({ prisma: f.prisma,
    storage: getStorage({ provider: 'filesystem', localPath: directory }), maxUploadBytes: 1_000_000 })
  const workbook = createEmptyWorkbook()
  workbook.model.setUserInput(0, 1, 1, 'sharpgrid_id')
  workbook.model.setUserInput(0, 1, 2, 'name')
  workbook.model.setUserInput(0, 2, 1, 'source-00123')
  workbook.model.setUserInput(0, 2, 2, 'Original business')
  workbook.model.newSheet()
  workbook.model.setUserInput(1, 1, 1, 'Instructions')
  const stored = await files.store({ organizationId: f.org.id, uploaderId: f.user.id,
    filename: 'source.xlsx', mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    body: Readable.from(exportXlsxBytes(workbook)), attribution: attributionFromActorContext(f.actor),
    scope: { projectId: f.project.id, teamId: f.team.id, spaceId: f.space.id } })
  const page = await f.provider.createPage({ organizationId: f.org.id, projectId: f.project.id,
    spaceId: f.space.id, title: 'source.xlsx', kind: 'file', attachmentId: stored.attachment.id,
    authorId: f.user.id, authorType: 'user', createdBy: f.user.id })
  let reads = 0
  const deps = { prisma: f.prisma, knowledgeProvider: f.provider,
    fileService: { ...files, openStream: async (...args: Parameters<typeof files.openStream>) => {
      reads++
      return files.openStream(...args)
    } }, requireActorContext: () => f.actor,
  } as unknown as Parameters<typeof registerKnowledgeWorkbookPreviewRoutes>[1]
  registerKnowledgeWorkbookPreviewRoutes(f.app, deps)
  registerKnowledgeWorkbookProgressRoutes(f.app, deps)
  const url = `/api/v1/knowledge/pages/${page.id}/versions/${page.latestVersion!.id}/workbook`
  const preview = await f.app.inject({ url: `${url}?sheet=Sheet1&firstRow=2&limit=1` })
  assert.equal(preview.statusCode, 200, preview.body)
  assert.deepEqual(preview.json().data.rows, [{ number: 2, cells: ['source-00123', 'Original business'] }])
  assert.equal(preview.headers['cache-control'], 'private, no-store')
  assert.equal(reads, 1)
  assert.equal((await f.app.inject({ url: `${url}?draftRevision=1` })).statusCode, 409)
  assert.equal(reads, 1, 'a mismatched revision is rejected before reading through FileService')
  const unknown = await f.app.inject({ url: url.replace(page.latestVersion!.id, randomUUID()) })
  assert.equal(unknown.statusCode, 404)
  assert.equal(reads, 1)
  const privateScope = await f.prisma.knowledgePageVersionBasisScope.create({ data: {
    organizationId: f.org.id, versionId: page.latestVersion!.id, scopeType: 'user', scopeId: randomUUID(),
  } })
  assert.ok([403, 404].includes((await f.app.inject({ url })).statusCode), 'a private version never opens its bytes')
  assert.equal(reads, 1)
  await f.prisma.knowledgePageVersionBasisScope.delete({ where: { id: privateScope.id } })
  f.actor.tenant.teamId = randomUUID()
  assert.equal((await f.app.inject({ url })).statusCode, 404)
  assert.equal(reads, 1)
  f.actor.tenant.teamId = f.team.id
  assert.equal((await f.app.inject({ url: `${url}?limit=101` })).statusCode, 400)
  assert.equal(reads, 1)
  const ledger = createEmptyWorkbook()
  for (const [index, name] of ['Source row', 'sharpgrid_id', 'Research status', 'CRM record URL'].entries()) {
    ledger.model.setUserInput(0, 1, index + 1, name)
  }
  for (const [index, value] of ['2', 'source-00123', 'Completed', 'https://crm.example.test/company'].entries()) {
    ledger.model.setUserInput(0, 2, index + 1, value)
  }
  const ledgerBytes = await files.store({ organizationId: f.org.id, uploaderId: f.user.id,
    filename: 'progress.xlsx', mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    body: Readable.from(exportXlsxBytes(ledger)), attribution: attributionFromActorContext(f.actor),
    scope: { projectId: f.project.id, teamId: f.team.id, spaceId: f.space.id } })
  const progressPage = await f.provider.createPage({ organizationId: f.org.id, projectId: f.project.id,
    spaceId: f.space.id, title: 'Research progress', kind: 'spreadsheet', attachmentId: ledgerBytes.attachment.id,
    authorId: f.user.id, authorType: 'user', createdBy: f.user.id })
  const linkBody = { sourceVersionId: page.latestVersion!.id, sheet: 'Sheet1',
    progressPageId: progressPage.id, expectedRevision: page.revision }
  const linkUrl = `/api/v1/knowledge/pages/${page.id}/workbook-progress`
  const linked = await f.app.inject({ method: 'POST', url: linkUrl, payload: linkBody })
  assert.equal(linked.statusCode, 200, linked.body)
  assert.equal((await f.app.inject({ method: 'POST', url: linkUrl, payload: linkBody })).statusCode, 409,
    'a stale linker cannot overwrite newer metadata')
  const unlink = { ...linkBody, progressPageId: null, expectedRevision: linked.json().data.revision }
  const otherSheet = preview.json().data.sheets[1].name
  const other = await f.app.inject({ url: `${url}?sheet=${encodeURIComponent(otherSheet)}` })
  assert.equal(other.statusCode, 200, other.body)
  assert.equal(other.json().data.progress.state, 'none')
  const wrongSheet = await f.app.inject({ method: 'POST', url: linkUrl, payload: { ...unlink, sheet: otherSheet } })
  assert.equal(wrongSheet.statusCode, 409, 'a different worksheet cannot clear the saved link')
  const withProgress = await f.app.inject({ url: `${url}?sheet=Sheet1&firstRow=2&limit=1` })
  assert.equal(withProgress.statusCode, 200, withProgress.body)
  assert.equal(withProgress.json().data.rows[0].progress.status, 'Completed')
  assert.equal(withProgress.json().data.rows[0].progress.fields['CRM record URL'], 'https://crm.example.test/company')
  const downloadUrl = `${url}-progress/download?sheet=Sheet1`
  assert.equal((await f.app.inject({ url: `${downloadUrl}&draftRevision=1` })).statusCode, 409)
  const annotated = await f.app.inject({ url: `${downloadUrl}&draftRevision=0` })
  assert.equal(annotated.statusCode, 200, annotated.body.slice(0, 120))
  const copy = await readWorkbookPreview(Readable.from(annotated.rawPayload), { sheet: 'Sheet1', firstRow: 2, limit: 1 })
  assert.equal(copy.rows[0]?.cells[0], 'source-00123')
  assert.equal(copy.rows[0]?.cells[2], 'Completed')
  assert.equal(copy.rows[0]?.cells[3], 'https://crm.example.test/company')
  const restricted = await f.prisma.knowledgePageVersionBasisScope.create({ data: {
    organizationId: f.org.id, versionId: progressPage.latestVersion!.id, scopeType: 'user', scopeId: randomUUID(),
  } })
  const hidden = await f.app.inject({ url: `${url}?sheet=Sheet1&firstRow=2&limit=1` })
  assert.equal(hidden.statusCode, 200, 'the readable original survives unavailable progress')
  assert.equal(hidden.json().data.progress.state, 'unavailable')
  assert.equal(hidden.json().data.rows[0].progress, undefined)
  assert.notEqual((await f.app.inject({ url: downloadUrl })).statusCode, 200)
  const unlinked = await f.app.inject({ method: 'POST', url: linkUrl, payload: unlink })
  assert.equal(unlinked.statusCode, 200, 'a file editor can unlink an unavailable spreadsheet')
  const cleared = await f.app.inject({ url: `${url}?sheet=Sheet1` })
  assert.equal(cleared.json().data.progress.state, 'none')
  await f.prisma.knowledgePageVersionBasisScope.delete({ where: { id: restricted.id } })
  const relinked = await f.app.inject({ method: 'POST', url: linkUrl,
    payload: { ...linkBody, expectedRevision: unlinked.json().data.revision } })
  assert.equal(relinked.statusCode, 200, relinked.body)
  await f.prisma.knowledgePageVersion.create({ data: { pageId: progressPage.id, versionNumber: 2,
    attachmentId: ledgerBytes.attachment.id, authorId: f.user.id, authorType: 'user' } })
  const privateHistory = await f.prisma.knowledgePageVersionBasisScope.create({ data: {
    organizationId: f.org.id, versionId: progressPage.latestVersion!.id, scopeType: 'user', scopeId: randomUUID(),
  } })
  const historical = await f.app.inject({ url: `${url}?sheet=Sheet1&firstRow=2&limit=1` })
  assert.equal(historical.json().data.progress.state, 'unavailable',
    'an accessible latest rendition cannot reveal mutable ledger metadata across private history')
  assert.equal(historical.json().data.progress.title, undefined)
  assert.notEqual((await f.app.inject({ url: downloadUrl })).statusCode, 200)
  await f.prisma.knowledgePageVersionBasisScope.delete({ where: { id: privateHistory.id } })
  const otherProject = await f.prisma.project.create({ data: { organizationId: f.org.id, name: 'Other team' } })
  const otherTeam = await f.prisma.team.create({ data: { projectId: otherProject.id, name: 'Other team' } })
  await f.prisma.project.update({ where: { id: otherProject.id }, data: { teamId: otherTeam.id } })
  await f.prisma.teamMember.create({ data: { teamId: otherTeam.id, userId: f.user.id } })
  const otherSpace = await f.prisma.knowledgeSpace.create({ data: { organizationId: f.org.id,
    projectId: otherProject.id, teamId: otherTeam.id, name: 'Other Docs', createdBy: f.user.id, visibility: 'organization' } })
  await f.prisma.knowledgePage.update({ where: { id: progressPage.id }, data: {
    spaceId: otherSpace.id, projectId: otherProject.id, teamId: otherTeam.id,
  } })
  const wrongTeam = await f.app.inject({ url: `${url}?sheet=Sheet1&firstRow=2&limit=1` })
  assert.equal(wrongTeam.statusCode, 200)
  assert.equal(wrongTeam.json().data.progress.state, 'unavailable', 'membership of both teams never combines progress')
  assert.notEqual((await f.app.inject({ url: downloadUrl })).statusCode, 200)
  await f.prisma.knowledgePage.update({ where: { id: progressPage.id }, data: {
    spaceId: f.space.id, projectId: f.project.id, teamId: f.team.id,
  } })
  const replacement = await files.store({ organizationId: f.org.id, uploaderId: f.user.id,
    filename: stored.attachment.filename, mime: stored.attachment.mime,
    body: Readable.from(exportXlsxBytes(ledger)), attribution: attributionFromActorContext(f.actor),
    scope: { projectId: f.project.id, teamId: f.team.id, spaceId: f.space.id } })
  const next = await f.provider.addFileVersion({ pageId: page.id, organizationId: f.org.id,
    attachmentId: replacement.attachment.id, authorType: 'user', authorId: f.user.id })
  assert.equal(next?.id, page.latestVersion!.id)
  assert.equal(next?.draftRevision, 1)
  const changed = await f.app.inject({ url: `${url}?draftRevision=1&sheet=Sheet1` })
  assert.equal(changed.statusCode, 200, changed.body)
  assert.equal(changed.json().data.progress.state, 'none', 'replaced bytes do not inherit old row matches')
  assert.equal(changed.json().data.rows[1].progress, undefined)
  const replaced = await f.provider.getPage(f.org.id, page.id)
  assert.ok(replaced)
  const wrongDraft = await f.app.inject({ method: 'POST', url: linkUrl,
    payload: { ...unlink, expectedRevision: replaced.revision, sourceDraftRevision: 1 } })
  assert.equal(wrongDraft.statusCode, 409, 'replaced bytes cannot remove an earlier draft’s link')
  assert.equal((await f.app.inject({ url: `${downloadUrl}&draftRevision=1` })).statusCode, 404)
  await f.prisma.storageUsageEvent.deleteMany({ where: { organizationId: f.org.id } })
  await f.prisma.attachment.deleteMany({ where: { organizationId: f.org.id } })
  f.markSuccessful()
})
