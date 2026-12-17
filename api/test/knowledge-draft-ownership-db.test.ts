import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import AdmZip from 'adm-zip'
import test from 'node:test'
import { applyTransferCopyAttachments, planTransferCopy } from '@nessie/knowledge'
import { ReferencedAttachmentError } from '@nessie/runtime'
import { registerKnowledgeArchiveRoutes } from '../src/routes/knowledge-archives.js'
import { writeKnowledgeFileVersion } from '../src/services/knowledge-file-version.js'
import { fixture } from './agent-core-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

const setup = async (t: test.TestContext) => {
  const f = await fixture(t)
  const space = await f.prisma.knowledgeSpace.findUniqueOrThrow({ where: { id: f.style.spaceId } })
  const store = async (text: string, knowledgePageId?: string, requestId?: string) => (await f.files.store({
    attribution: { ...f.input.attribution, requestId }, organizationId: f.org.id, uploaderId: f.owner.id,
    filename: 'notes.md', mime: 'text/markdown', body: Readable.from([text]), knowledgePageId,
    scope: { projectId: space.projectId, teamId: f.team.id, spaceId: space.id },
  })).attachment
  const createFile = (attachmentId: string) => f.provider.createPage({
    ...f.input, kind: 'file', title: 'notes.md', spaceId: space.id, createdBy: f.owner.id, attachmentId,
  })
  const save = async (pageId: string) => {
    const page = (await f.provider.getPage(f.org.id, pageId))!
    return writeKnowledgeFileVersion({
      actor: f.actor, body: Object.assign(Readable.from(['# Replacement']), { truncated: false }),
      fileService: f.files, filename: 'notes.md', mime: 'text/markdown', markdown: true, page,
      prisma: f.prisma, provider: f.provider, expectedLatestVersionId: page.latestVersion!.id,
      expectedDraftRevision: page.latestVersion!.draftRevision ?? 0,
    })
  }
  const free = (id: string, expectedKnowledgePageId?: string) =>
    f.files.delete(id, f.org.id, f.input.attribution, undefined, { onlyUnreferenced: true, expectedKnowledgePageId })
  return { ...f, space, store, createFile, save, free }
}

dbTest('superseding or restoring a file draft cannot release its live drawer attachment', async t => {
  const f = await setup(t)
  const first = await f.store('# Published')
  const file = await f.createFile(first.id)
  await f.provider.publishPage({ ...f.input, pageId: file.id })
  const drawer = await f.store('# Genuine drawer', file.id)
  const draft = await f.provider.addFileVersion({ ...f.input, pageId: file.id, attachmentId: drawer.id })
  await assert.rejects(f.free(drawer.id, file.id), ReferencedAttachmentError)
  const attempted: string[] = []
  await f.provider.restoreVersion({
    ...f.input, pageId: file.id, versionId: file.latestVersion!.id,
    releaseAttachment: async id => { attempted.push(id); await f.free(id) },
  })
  assert.deepEqual(attempted, [], 'the shared writer offers no drawer bytes to any synchronous caller')
  assert.equal(await f.prisma.queueJob.count({ where: { topic: 'knowledge.draft_file_cleanup',
    idempotencyKey: { endsWith: drawer.id } } }), 0)
  assert.equal(await f.free(drawer.id), false, 'a previously enqueued cleanup still fails closed')
  await f.provider.addFileVersion({ ...f.input, pageId: file.id, attachmentId: drawer.id })
  assert.equal((await f.save(file.id)).kind, 'created')
  assert.equal((await f.storage.get(drawer.storageKey))?.toString(), '# Genuine drawer')
  assert.equal((await f.prisma.attachment.findUniqueOrThrow({ where: { id: drawer.id } })).knowledgePageId, file.id)
  assert.equal(await f.free(drawer.id, f.style.pageId), false)
  assert.equal(await f.free(drawer.id, file.id), true)
  assert.equal(draft?.versionNumber, 2)
  f.markSuccessful()
})

dbTest('an unpublished copy accounts its retired version source without keeping a drawer file', async t => {
  const f = await setup(t)
  const source = await f.store('# Source')
  const original = await f.createFile(source.id)
  const plan = await f.prisma.$transaction(tx => planTransferCopy(tx, {
    organizationId: f.org.id, targetSpace: f.space, parentPageId: null, startPosition: 0,
    actor: { actorType: 'user', actorId: f.owner.id }, sourceSpaceName: f.space.name,
    nodes: [{ ...original, taskId: original.taskId ?? null, isRoot: true, depth: 0 }],
  }))
  await applyTransferCopyAttachments(f.files, f.prisma, {
    organizationId: f.org.id, actorUserId: f.owner.id, work: plan.attachmentWork, targetSpace: f.space,
    attribution: f.input.attribution,
  })
  const copy = (await f.provider.getPage(f.org.id, plan.idMap[0]!.pageId))!
  const id = copy.latestVersion!.attachmentId!
  assert.equal((await f.prisma.attachment.findUniqueOrThrow({ where: { id } })).knowledgePageId, null)
  assert.equal((await f.save(copy.id)).kind, 'created')
  assert.equal(await f.prisma.attachment.findUnique({ where: { id } }), null)
  assert.ok(await f.storage.get(source.storageKey))
  const events = await f.prisma.storageUsageEvent.findMany({ where: { attachmentId: id },
    select: { operation: true, deltaBytes: true, projectId: true, spaceId: true, teamId: true } })
  const charge = events.find(event => event.operation === 'store')!
  assert.deepEqual(events.find(event => event.operation === 'delete'),
    { ...charge, operation: 'delete', deltaBytes: -charge.deltaBytes })
  f.markSuccessful()
})

dbTest('legacy copy provenance releases a synthetic drawer link even after a rename', async t => {
  const f = await setup(t)
  const first = await f.store('# Placeholder')
  const page = await f.createFile(first.id)
  const requestId = randomUUID()
  const copied = await f.store('# Legacy copy source', page.id, requestId)
  await f.prisma.knowledgePageVersion.update({
    where: { id: page.latestVersion!.id }, data: { attachmentId: copied.id },
  })
  await f.prisma.auditLog.create({ data: { organizationId: f.org.id, actorId: f.owner.id, actorType: 'user',
    action: 'kb.page.created', outcome: 'success', resourceType: 'knowledge_page', resourceId: page.id,
    requestId, metadata: { copiedFromPageId: randomUUID() } } })
  await f.provider.updatePage(page.id, { ...f.input, title: 'Renamed copy.md' })
  assert.equal((await f.prisma.attachment.findUniqueOrThrow({ where: { id: copied.id } })).knowledgePageId, null)
  assert.equal((await f.save(page.id)).kind, 'created')
  assert.equal(await f.storage.get(copied.storageKey), null)
  f.markSuccessful()
})

dbTest('an exact file link can read a superseded pin without listing it in history', async t => {
  const f = await setup(t)
  const old = await f.store('# Pinned text')
  const pinned = await f.createFile(old.id)
  const first = pinned.latestVersion!
  await f.prisma.knowledgePageVersion.update({ where: { id: first.id }, data: { draftPinned: true } })
  assert.equal((await f.save(pinned.id)).kind, 'created')
  const head = (await f.provider.getPage(f.org.id, pinned.id))!.latestVersion!
  const history = `/api/v1/knowledge/pages/${pinned.id}/versions`
  const list = await f.app.inject({ url: history })
  assert.equal(list.statusCode, 200, list.body)
  assert.deepEqual(list.json().data.map((version: { id: string }) => version.id), [head.id])
  const read = (versionId: string, revision: number) =>
    f.app.inject({ url: `${history}/${versionId}?draftRevision=${revision}` })
  const exact = await read(first.id, 0)
  assert.equal(exact.statusCode, 200, exact.body)
  assert.equal(exact.json().data.attachmentId, old.id)
  assert.equal((await read(head.id, 0)).statusCode, 409)
  await f.prisma.knowledgePageVersionBasisScope.create({ data: {
    organizationId: f.org.id, versionId: first.id, scopeType: 'user', scopeId: f.other.id,
  } })
  const denied = await read(first.id, 0)
  assert.ok(denied.statusCode === 403 || denied.statusCode === 404, denied.body)
  assert.doesNotMatch(denied.body, /Pinned text/)
  f.markSuccessful()
})

dbTest('archive listings, entry previews and extraction use the same observed draft', async t => {
  const f = await setup(t)
  const deps = { prisma: f.prisma, knowledgeProvider: f.provider, fileService: f.files,
    requireActorContext: () => f.actor } as unknown as Parameters<typeof registerKnowledgeArchiveRoutes>[1]
  registerKnowledgeArchiveRoutes(f.app, deps)
  const bytes = (text: string) => {
    const archive = new AdmZip()
    archive.addFile('item.txt', Buffer.from(text))
    return archive.toBuffer()
  }
  const store = async (text: string) => (await f.files.store({
    attribution: f.input.attribution, organizationId: f.org.id, uploaderId: f.owner.id,
    filename: 'sample.zip', mime: 'application/zip', body: Readable.from([bytes(text)]),
    scope: { projectId: f.space.projectId, teamId: f.team.id, spaceId: f.space.id },
  })).attachment
  const original = await store('Original')
  const page = await f.provider.createPage({
    ...f.input, kind: 'file', title: 'sample.zip', spaceId: f.space.id, createdBy: f.owner.id, attachmentId: original.id,
  })
  const version = `/api/v1/knowledge/pages/${page.id}/versions/${page.latestVersion!.id}`
  assert.equal((await f.app.inject({ url: `${version}/archive?draftRevision=0` })).statusCode, 200)
  await f.provider.addFileVersion({ ...f.input, pageId: page.id, attachmentId: (await store('Replacement')).id })
  for (const path of ['archive', 'zip', 'archive/entry', 'zip/entry']) {
    const read = await f.app.inject({ url: `${version}/${path}?draftRevision=0&path=item.txt` })
    assert.equal(read.statusCode, 409, read.body)
  }
  const stale = await f.app.inject({ method: 'POST', url: `${version}/unarchive?draftRevision=0` })
  assert.equal(stale.statusCode, 409, stale.body)
  const current = await f.app.inject({ url: `${version}/archive/entry?draftRevision=1&path=item.txt` })
  assert.equal(current.statusCode, 200, current.body)
  assert.equal(current.json().data.text, 'Replacement')
  f.markSuccessful()
})
