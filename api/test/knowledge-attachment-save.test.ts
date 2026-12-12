import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import test, { type TestContext } from 'node:test'
import { purgeArchiveFileCleanups } from '@nessie/knowledge'
import { createFileService, attributionFromActorContext, collectStream, type FileService } from '@nessie/runtime'
import { getStorage } from '@nessie/runtime'
import { registerKnowledgeAttachmentSaveRoutes } from '../src/routes/knowledge-attachment-save.js'
import { registerKnowledgeBaseFileRoutes } from '../src/routes/knowledge-base-files.js'
import { makeDocx } from '../../packages/knowledge/test/docx-import-fixture.js'
import { seedKnowledgeCreation } from './support/knowledge-creation-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

const setup = async (t: TestContext, mutateFiles?: (files: FileService) => FileService) => {
  const fixture = await seedKnowledgeCreation(t)
  const { prisma, actor, org, user, project, team, app } = fixture
  const path = await mkdtemp(join(tmpdir(), 'nessie-chat-docs-'))
  t.after(() => rm(path, { recursive: true, force: true }))
  await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
  await prisma.teamMember.create({ data: { teamId: team.id, userId: user.id } })
  const channel = await prisma.channel.create({ data: { organizationId: org.id, projectId: project.id,
    teamId: team.id, slug: `chat-docs-${randomUUID()}`, label: 'Private chat', visibility: 'private',
    members: { create: { userId: user.id } } } })
  const thread = await prisma.thread.create({ data: { channelId: channel.id, title: 'Files' } })
  const message = await prisma.message.create({ data: { threadId: thread.id, role: 'user',
    userId: user.id, content: 'Shared file: pasted-text.txt' } })
  const files = createFileService({ prisma,
    storage: getStorage({ provider: 'filesystem', localPath: path }), maxUploadBytes: 1_000_000 })
  let copies = 0
  const wrapped = mutateFiles?.(files) ?? files
  const fileService: FileService = { ...wrapped, copy: async (...args) => {
    copies += 1
    return wrapped.copy(...args)
  } }
  const deps = { prisma, fileService, knowledgeProvider: fixture.provider,
    requireActorContext: () => actor } as unknown as Parameters<typeof registerKnowledgeAttachmentSaveRoutes>[1]
  registerKnowledgeAttachmentSaveRoutes(app, deps)
  registerKnowledgeBaseFileRoutes(app, deps)
  const upload = async (filename = 'pasted-text.txt', mime = 'text/plain', text: string | Buffer = 'the source file') => {
    const stored = await files.store({ organizationId: org.id, uploaderId: user.id, filename, mime,
      messageId: message.id, body: Readable.from(typeof text === 'string' ? Buffer.from(text) : text), attribution: attributionFromActorContext(actor) })
    return stored.attachment
  }
  const save = (id: string, payload: Record<string, unknown>) => app.inject({ method: 'POST',
    url: `/api/attachments/${id}/save-to-docs`, payload })
  const cleanupFiles = async () => {
    await prisma.storageUsageEvent.deleteMany({ where: { organizationId: org.id } })
    await prisma.attachment.deleteMany({ where: { organizationId: org.id } })
  }
  t.after(cleanupFiles)
  return { ...fixture, files, upload, save, channel, message, path, copies: () => copies }
}

dbTest('chat save copies original bytes into the selected folder and leaves the message reference intact', async (t) => {
  const f = await setup(t)
  await f.prisma.policyRule.create({ data: { organizationId: f.org.id, scope: 'organization', scopeId: f.org.id,
    resourceType: 'knowledge_page', action: 'read', effect: 'allow', createdBy: f.user.id,
    bindings: { create: { actorType: 'role', actorId: '*' } } } })
  const folder = await f.provider.createPage({ organizationId: f.org.id, projectId: f.project.id,
    spaceId: f.space.id, kind: 'folder', title: 'Receipts', createdBy: f.user.id,
    authorId: f.user.id, authorType: 'user' })
  const source = await f.upload()
  const key = randomUUID()
  const origin = await f.app.listen({ host: '127.0.0.1', port: 0 })
  const first = await fetch(`${origin}/api/attachments/${source.id}/save-to-docs`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ spaceId: f.space.id, parentPageId: folder.id, key }),
  })
  const saved = await first.text()
  assert.equal(first.status, 201, saved)
  const result = JSON.parse(saved).data
  assert.equal(result.spaceId, f.space.id)
  assert.equal(result.path, `/knowledge-base/spaces/${f.space.id}?pageId=${result.pageId}`)
  const pageUrl = `${origin}/api/knowledge-base/pages/${result.pageId}`
  const readback = await fetch(pageUrl)
  assert.equal(readback.status, 200)
  const page = JSON.parse(await readback.text()).data
  assert.equal(page.parentPageId, folder.id)
  assert.equal(page.title, source.filename)
  const copyId = page.latestVersion.attachmentId
  assert.notEqual(copyId, source.id)
  const copy = await f.prisma.attachment.findUniqueOrThrow({ where: { id: copyId } })
  assert.equal(copy.knowledgePageId, page.id)
  assert.equal(copy.messageId, null)
  const original = await f.prisma.attachment.findUniqueOrThrow({ where: { id: source.id } })
  assert.equal(original.messageId, f.message.id)
  assert.equal(original.knowledgePageId, null)
  assert.notEqual(copy.storageKey, original.storageKey)
  const download = await fetch(`${pageUrl}/versions/${page.latestVersion.id}/download`)
  assert.equal(download.status, 200)
  assert.equal(await download.text(), 'the source file')
  const replay = await f.save(source.id, { spaceId: f.space.id, parentPageId: folder.id, key })
  assert.equal(replay.statusCode, 201, replay.body)
  assert.deepEqual(replay.json().data, result)
  assert.equal(f.copies(), 1, 'lost-response retry uses the durable receipt before copying again')
  assert.equal(await f.prisma.attachment.count({ where: { organizationId: f.org.id } }), 2)
  const operationId = randomUUID()
  await f.provider.archivePage(f.org.id, page.id, {
    operationId, cleanupAttribution: attributionFromActorContext(f.actor),
  })
  await purgeArchiveFileCleanups(f.prisma, f.files, { operationId, folderSync: false })
  assert.equal(await f.files.openStream(copyId, f.org.id), null)
  const remaining = await f.files.openStream(source.id, f.org.id)
  assert.equal((await collectStream(remaining!.stream)).toString(), 'the source file')
  f.markSuccessful()
})

dbTest('concurrent retries converge on one file, page and receipt; source and folder collisions are refused', async (t) => {
  const f = await setup(t)
  const source = await f.upload()
  const key = randomUUID()
  const payload = { key, spaceId: f.space.id }
  const responses = await Promise.all([f.save(source.id, payload), f.save(source.id, payload)])
  for (const response of responses) assert.equal(response.statusCode, 201, response.body)
  assert.deepEqual(responses[0]!.json().data, responses[1]!.json().data)
  assert.equal(await f.prisma.knowledgePage.count({ where: { spaceId: f.space.id } }), 1)
  assert.equal(await f.prisma.operationReceipt.count({
    where: { scopeKind: 'knowledge_page_creation', organizationId: f.org.id },
  }), 1)
  assert.equal(await f.prisma.attachment.count({ where: { organizationId: f.org.id } }), 2)
  const other = await f.upload('other.txt')
  const collision = await f.save(other.id, payload)
  assert.equal(collision.statusCode, 409, collision.body)
  const wrongFolder = await f.save(source.id, { ...payload, parentPageId: randomUUID() })
  assert.equal(wrongFolder.statusCode, 409, wrongFolder.body)
  f.markSuccessful()
})

dbTest('a private source or another selected team is refused before copying any bytes', async (t) => {
  const f = await setup(t)
  const source = await f.upload()
  await f.prisma.channelMember.deleteMany({ where: { channelId: f.channel.id, userId: f.user.id } })
  const privateDenied = await f.save(source.id, { spaceId: f.space.id, key: randomUUID() })
  assert.equal(privateDenied.statusCode, 404, privateDenied.body)
  assert.equal(f.copies(), 0)
  await f.prisma.channelMember.create({ data: { channelId: f.channel.id, userId: f.user.id } })
  const otherProject = await f.prisma.project.create({ data: { organizationId: f.org.id, name: 'Other team project' } })
  const otherTeam = await f.prisma.team.create({ data: { projectId: otherProject.id, name: 'Other team' } })
  await f.prisma.project.update({ where: { id: otherProject.id }, data: { teamId: otherTeam.id } })
  const otherSpace = await f.prisma.knowledgeSpace.create({ data: { organizationId: f.org.id,
    projectId: otherProject.id, teamId: otherTeam.id, name: 'Other Docs', createdBy: f.user.id, visibility: 'organization' } })
  const targetDenied = await f.save(source.id, { spaceId: otherSpace.id, key: randomUUID() })
  assert.equal(targetDenied.statusCode, 404, targetDenied.body)
  assert.equal(f.copies(), 0)
  await f.prisma.channel.update({ where: { id: f.channel.id },
    data: { teamId: otherTeam.id, projectId: otherProject.id } })
  const sourceDenied = await f.save(source.id, { spaceId: f.space.id, key: randomUUID() })
  assert.equal(sourceDenied.statusCode, 404, sourceDenied.body)
  assert.equal(f.copies(), 0)
  f.markSuccessful()
})

dbTest('read-only folders, non-folder parents and existing Docs attachments cannot accept a chat save', async (t) => {
  const f = await setup(t)
  const source = await f.upload()
  await f.prisma.knowledgeSpace.update({ where: { id: f.space.id },
    data: { createdBy: randomUUID(), writeRestricted: true } })
  const denied = await f.save(source.id, { spaceId: f.space.id, key: randomUUID() })
  assert.equal(denied.statusCode, 403, denied.body)
  assert.equal(f.copies(), 0)
  await f.prisma.knowledgeSpace.update({ where: { id: f.space.id }, data: { createdBy: f.user.id } })
  const invalidParent = await f.save(source.id, { spaceId: f.space.id, parentPageId: randomUUID(), key: randomUUID() })
  assert.equal(invalidParent.statusCode, 409, invalidParent.body)
  assert.equal(await f.prisma.attachment.count({ where: { organizationId: f.org.id } }), 1)
  const saved = await f.save(source.id, { spaceId: f.space.id, key: randomUUID() })
  const page = await f.provider.getPage(f.org.id, saved.json().data.pageId)
  const docsDenied = await f.save(page!.latestVersion!.attachmentId!, { spaceId: f.space.id, key: randomUUID() })
  assert.equal(docsDenied.statusCode, 404, docsDenied.body)
  f.markSuccessful()
})

dbTest('a failed owning write rolls back page, receipt, copied blob and storage ledger together', async (t) => {
  const f = await setup(t, (files) => ({ ...files, copy: (id, input) => files.copy(id, { ...input,
    onStored: async (tx, attachment) => { await input.onStored?.(tx, attachment); throw new Error('Controlled write failure') },
  }) }))
  const source = await f.upload()
  const response = await f.save(source.id, { spaceId: f.space.id, key: randomUUID() })
  assert.equal(response.statusCode, 500, response.body)
  assert.equal(await f.prisma.knowledgePage.count({ where: { spaceId: f.space.id } }), 0)
  assert.equal(await f.prisma.operationReceipt.count({
    where: { scopeKind: 'knowledge_page_creation', organizationId: f.org.id },
  }), 0)
  assert.equal(await f.prisma.attachment.count({ where: { organizationId: f.org.id } }), 1)
  const ledger = await f.prisma.storageUsageEvent.aggregate({ _sum: { deltaBytes: true },
    where: { organizationId: f.org.id } })
  assert.equal(ledger._sum.deltaBytes, source.sizeBytes)
  const tree = await readdir(f.path, { recursive: true, withFileTypes: true })
  assert.equal(tree.filter((entry) => entry.isFile()).length, 1, 'only the source blob remains on disk')
  f.markSuccessful()
})

dbTest('Markdown copies preserve BOM bytes, the exact source hash and their rendered body projection', async (t) => {
  const f = await setup(t)
  const bytes = Buffer.from('\uFEFF# Poznámky\n\nSaved source text.\n')
  const source = await f.upload('notes.md', 'text/markdown', bytes.toString('utf8'))
  const response = await f.save(source.id, { spaceId: f.space.id, key: randomUUID() })
  assert.equal(response.statusCode, 201, response.body)
  const page = await f.provider.getPage(f.org.id, response.json().data.pageId)
  assert.match(page!.latestVersion!.body!, /<h1>Poznámky<\/h1>/)
  assert.equal(page!.latestVersion!.sourceContentHash, createHash('sha256').update(bytes).digest('hex'))
  const copied = await f.files.openStream(page!.latestVersion!.attachmentId!, f.org.id)
  assert.deepEqual(await collectStream(copied!.stream), bytes)
  f.markSuccessful()
})

dbTest('saving a chat Word file imports one editable document and retains its independent original', async t => {
  const f = await setup(t)
  const bytes = await makeDocx()
  const source = await f.upload('Plan.docx',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document', bytes)
  const key = randomUUID()
  const result = await f.save(source.id, { spaceId: f.space.id, key })
  assert.equal(result.statusCode, 201, result.body)
  const page = await f.provider.getPage(f.org.id, result.json().data.pageId)
  assert.equal(page?.kind, 'document')
  assert.match(page!.latestVersion!.body!, /<h1>Project plan<\/h1>/)
  assert.match(page!.latestVersion!.body!, /data:image\/png;base64,/)
  assert.notEqual(page!.latestVersion!.attachmentId, source.id)
  const original = await f.files.openStream(page!.latestVersion!.attachmentId!, f.org.id)
  assert.deepEqual(await collectStream(original!.stream), bytes)
  assert.equal((await f.save(source.id, { spaceId: f.space.id, key })).statusCode, 201)
  assert.equal(f.copies(), 1, 'retry uses the existing imported document')
  const sourceRow = await f.prisma.attachment.findUniqueOrThrow({ where: { id: source.id } })
  assert.equal(sourceRow.messageId, f.message.id)
  assert.equal(sourceRow.knowledgePageId, null)
  f.markSuccessful()
})
