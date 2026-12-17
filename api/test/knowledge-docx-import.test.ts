import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import multipart from '@fastify/multipart'
import { createFileService, getStorage, type FileService } from '@nessie/runtime'
import { makeDocx } from '../../packages/knowledge/test/docx-import-fixture.js'
import { seedKnowledgeCreation } from './support/knowledge-creation-fixture.js'
import { registerKnowledgeBaseFileRoutes } from '../src/routes/knowledge-base-files.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('DOCX upload is editable while every version retains the authorized original', async t => {
  let files: FileService
  const f = await seedKnowledgeCreation(t, { importDocxOnCreate: true,
    readMarkdownAttachment: async (id, organizationId) =>
      (await files.openStream(id, organizationId))?.stream ?? null })
  // Original-byte downloads use the file route's read policy, separately from
  // the creation fixture's page-view policy. Selected-team checks still apply.
  await f.prisma.policyRule.create({ data: { organizationId: f.org.id, scope: 'organization', scopeId: f.org.id,
    resourceType: 'knowledge_page', action: 'read', effect: 'allow', createdBy: f.user.id,
    bindings: { create: { actorType: 'role', actorId: '*' } } } })
  const directory = await mkdtemp(join(tmpdir(), 'nessie-docx-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  files = createFileService({ prisma: f.prisma,
    storage: getStorage({ provider: 'filesystem', localPath: directory }), maxUploadBytes: 10 * 1024 * 1024 })
  await f.app.register(multipart)
  registerKnowledgeBaseFileRoutes(f.app, { prisma: f.prisma, knowledgeProvider: f.provider, fileService: files,
    requireActorContext: () => f.actor } as unknown as Parameters<typeof registerKnowledgeBaseFileRoutes>[1])
  const bytes = await makeDocx()
  const upload = async (body: Buffer, targetSpaceId = f.space.id) => {
    const boundary = 'docx-native-test'
    return f.app.inject({ method: 'POST', url: `/api/v1/knowledge/spaces/${targetSpaceId}/files`,
      headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
      payload: Buffer.concat([Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="Plan.docx"\r\nContent-Type: application/vnd.openxmlformats-officedocument.wordprocessingml.document\r\n\r\n`), body,
        Buffer.from(`\r\n--${boundary}--\r\n`)]) })
  }
  const response = await upload(bytes)
  assert.equal(response.statusCode, 201, response.body)
  const page = response.json().data
  assert.equal(page.kind, 'document')
  assert.equal(page.metadata.docxImport, true)
  assert.equal(page.metadata.docxOriginalFilename, 'Plan.docx')
  assert.equal(page.latestVersion.sourceContentHash, null, 'native body retains its own integrity authority')
  assert.match(page.latestVersion.body, /<h1>Project plan<\/h1>/)
  assert.match(page.latestVersion.body, /<table>/)
  assert.match(page.latestVersion.body, /data:image\/png;base64,/)
  const originalId = page.latestVersion.attachmentId
  const download = (versionId: string) => f.app.inject({ method: 'GET',
    url: `/api/v1/knowledge/pages/${page.id}/versions/${versionId}/download` })
  const downloaded = await download(page.latestVersion.id)
  assert.equal(downloaded.statusCode, 200, downloaded.body)
  assert.deepEqual(downloaded.rawPayload, bytes)
  const blind = await f.app.inject({ method: 'PATCH', url: `/api/v1/knowledge/pages/${page.id}`,
    payload: { body: '<p>Unobserved draft replacement</p>' } })
  assert.equal(blind.statusCode, 409, blind.body)
  assert.equal(blind.json().error.code, 'KNOWLEDGE_PAGE_REVISION_CONFLICT')
  const preliminary = await f.provider.updatePage(page.id, { organizationId: f.org.id,
    authorType: 'user', authorId: f.user.id, body: page.latestVersion.body + '<p>Draft edit</p>' })
  assert.equal(preliminary!.latestVersion!.id, page.latestVersion.id)
  assert.equal(preliminary!.latestVersion!.draftRevision, 1)
  assert.equal(preliminary!.latestVersion!.attachmentId, originalId)
  await f.provider.publishPage({ organizationId: f.org.id, actorUserId: f.user.id, pageId: page.id,
    expectedVersionId: page.latestVersion.id, expectedDraftRevision: 1 })
  const editedBody = page.latestVersion.body.replace('Bold detail', 'Edited detail')
  const edit = await f.app.inject({ method: 'PATCH', url: `/api/v1/knowledge/pages/${page.id}`,
    payload: { body: editedBody } })
  assert.equal(edit.statusCode, 200, edit.body)
  const edited = await f.provider.getPage(f.org.id, page.id)
  assert.equal(edited?.latestVersion?.attachmentId, originalId)
  assert.equal(edited?.latestVersion?.sourceContentHash, null)
  assert.match(edited!.latestVersion!.body!, /Edited detail/)
  assert.match(edited!.latestVersion!.body!, /data:image\/png;base64,/)
  assert.deepEqual((await download(edited!.latestVersion!.id)).rawPayload, bytes)
  const original = await f.provider.listVersions(f.org.id, page.id)
  assert.ok(original.length >= 2)
  assert.ok(original.every(version => version.attachmentId === originalId))
  assert.match(original.find(version => version.id === page.latestVersion.id)!.body!, /Bold detail/)
  assert.equal(await f.prisma.queueJob.count({ where: {
    idempotencyKey: `kb-extract:${page.id}:${page.latestVersion.id}`,
  } }), 0, 'native imports must not enqueue file extraction that could replace their editable body')
  const restored = await f.provider.restoreVersion({ organizationId: f.org.id, pageId: page.id,
    versionId: page.latestVersion.id, authorType: 'user', authorId: f.user.id })
  assert.equal(restored?.latestVersion?.attachmentId, originalId)
  assert.match(restored!.latestVersion!.body!, /Bold detail/)
  assert.deepEqual((await download(restored!.latestVersion!.id)).rawPayload, bytes)
  const before = await f.prisma.knowledgePage.count({ where: { spaceId: f.space.id } })
  assert.equal((await upload(Buffer.from('invalid DOCX'))).statusCode, 409)
  assert.equal(await f.prisma.knowledgePage.count({ where: { spaceId: f.space.id } }), before)
  assert.equal(await f.prisma.attachment.count({ where: { organizationId: f.org.id } }), 1,
    'malformed imports roll back their uploaded bytes and attachment rows')
  const otherProject = await f.prisma.project.create({ data: { organizationId: f.org.id, name: 'Other team' } })
  const otherTeam = await f.prisma.team.create({ data: { projectId: otherProject.id, name: 'Other team' } })
  await f.prisma.project.update({ where: { id: otherProject.id }, data: { teamId: otherTeam.id } })
  f.actor.tenant.teamId = otherTeam.id as never
  assert.equal((await download(edited!.latestVersion!.id)).statusCode, 404)
  assert.equal((await upload(bytes)).statusCode, 404, 'selected team bounds imports too')
  f.actor.tenant.teamId = f.team.id as never
  const historical = await download(page.latestVersion.id)
  assert.deepEqual(historical.rawPayload, bytes)
  // The original is referenced and cannot be replaced through the file writer.
  const replacement = await f.app.inject({ method: 'POST', url: `/api/v1/knowledge/pages/${page.id}/file-version` })
  assert.equal(replacement.statusCode, 400)
  assert.equal(replacement.json().error.code, 'NOT_A_FILE_NODE')
  f.markSuccessful()
})
