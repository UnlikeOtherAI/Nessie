import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import type { FileService } from '@nessie/runtime'

import { agentCoreTokenBudget, writeCanonicalAgentCore } from '../src/agent-core-write.js'

import { KnowledgeConflictError } from '../src/errors.js'
import { replaceKnowledgePageVersionChunks } from '../src/native-chunks.js'
import { createNativeKnowledgeProvider } from '../src/native-provider.js'
import { KnowledgePageRevisionConflictError } from '../src/types.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

const seed = async (t: test.TestContext) => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const emails = [`collapse-a-${suffix}@test.local`, `collapse-b-${suffix}@test.local`]
  const organization = await prisma.organization.create({ data: { name: `version-collapse-${suffix}` } })
  t.after(async () => {
    await prisma.organization.deleteMany({ where: { id: organization.id } })
    await prisma.user.deleteMany({ where: { email: { in: emails } } })
    await prisma.$disconnect()
  })
  const [alice, bob] = await Promise.all(emails.map((email) =>
    prisma.user.create({ data: { displayName: email, email } })))
  const project = await prisma.project.create({ data: { name: `collapse-${suffix}`, organizationId: organization.id } })
  const space = await prisma.knowledgeSpace.create({
    data: { createdBy: alice!.id, name: `collapse-${suffix}`, organizationId: organization.id,
      projectId: project.id, visibility: 'project' },
  })
  const markdown = new Map<string, string>()
  const provider = createNativeKnowledgeProvider(prisma, {
    readMarkdownAttachment: async (attachmentId) => {
      const text = markdown.get(attachmentId)
      return text === undefined ? null : Readable.from([Buffer.from(text)])
    },
  })
  const as = (user: { id: string }) => ({ authorId: user.id, authorType: 'user' as const, organizationId: organization.id })
  const versions = (pageId: string) => prisma.knowledgePageVersion.findMany({
    where: { pageId }, orderBy: [{ versionNumber: 'asc' }, { draftRevision: 'asc' }],
    select: { attachmentId: true, authorId: true, body: true, id: true, versionNumber: true, draftRevision: true },
  })
  const pageRow = (pageId: string) => prisma.knowledgePage.findUniqueOrThrow({
    where: { id: pageId }, select: { openVersionId: true, publishedVersionId: true, revision: true, status: true },
  })
  const createDocument = (body: string) => provider.createPage({
    ...as(alice!), body, createdBy: alice!.id, projectId: project.id, spaceId: space.id, title: 'Runbook',
  })
  const markdownAttachment = async (text: string) => {
    const attachment = await prisma.attachment.create({ data: {
      filename: 'notes.md', kind: 'file', mime: 'text/markdown; charset=utf-8', organizationId: organization.id,
      sizeBytes: BigInt(text.length), storageKey: `version-collapse/${randomUUID()}`, uploaderId: alice!.id,
    } })
    markdown.set(attachment.id, text)
    return attachment.id
  }
  return { alice: alice!, as, bob: bob!, createDocument, markdown, markdownAttachment, organization, pageRow, prisma,
    project, provider, space, versions }
}

dbTest('unpublished edits keep one draft across writers and seals, and publication advances the number', async (t) => {
  const s = await seed(t)
  const page = await s.createDocument('<p>one</p>')
  const draftId = page.latestVersion!.id
  const first = await s.provider.updatePage(page.id, {
    ...s.as(s.alice), body: '<p>two</p>', expectedRevision: 0, versionIntent: 'autosave',
  })
  assert.equal(first?.revision, 1)
  assert.equal(first?.latestVersion?.id, draftId)
  assert.equal(first?.latestVersion?.draftRevision, 1)

  await s.provider.updatePage(page.id, { ...s.as(s.alice), body: '<p>two</p>', versionIntent: 'version' })
  const second = await s.provider.updatePage(page.id, { ...s.as(s.bob), body: '<p>three</p>', expectedRevision: 1 })
  assert.equal(second?.revision, 2)
  assert.deepEqual(await s.versions(page.id), [{
    id: draftId, versionNumber: 1, draftRevision: 2, body: '<p>three</p>', authorId: s.bob.id, attachmentId: null,
  }])

  await assert.rejects(s.provider.updatePage(page.id, {
    ...s.as(s.alice), body: '<p>stale</p>', expectedRevision: 1,
  }), (error: unknown) => error instanceof KnowledgePageRevisionConflictError && error.currentRevision === 2)
  await assert.rejects(s.provider.publishPage({
    organizationId: s.organization.id, pageId: page.id, expectedVersionId: draftId, expectedDraftRevision: 1,
  }), KnowledgeConflictError)
  await s.provider.publishPage({
    organizationId: s.organization.id, pageId: page.id, expectedVersionId: draftId, expectedDraftRevision: 2,
  })
  const next = await s.provider.updatePage(page.id, { ...s.as(s.alice), body: '<p>four</p>' })
  const edited = await s.provider.updatePage(page.id, { ...s.as(s.alice), body: '<p>five</p>' })
  assert.equal(edited?.latestVersion?.id, next?.latestVersion?.id)
  assert.equal(edited?.publishedVersionId, draftId)
  assert.deepEqual((await s.versions(page.id)).map(row => [row.versionNumber, row.draftRevision, row.body]),
    [[1, 2, '<p>three</p>'], [2, 1, '<p>five</p>']])
})

dbTest('a legacy stack keeps its history and edits the newest unpublished version', async (t) => {
  const s = await seed(t)
  const page = await s.createDocument('first')
  const head = await s.prisma.knowledgePageVersion.create({
    data: { ...{ authorId: s.alice.id, authorType: 'user' }, pageId: page.id, versionNumber: 3, body: 'stacked' },
  })
  const edited = await s.provider.updatePage(page.id, { ...s.as(s.bob), body: 'new' })
  assert.equal(edited?.latestVersion?.id, head.id)
  assert.deepEqual((await s.versions(page.id)).map(row => [row.versionNumber, row.draftRevision, row.body]),
    [[1, 0, 'first'], [3, 1, 'new']])
})

dbTest('an owner keeps a published document published while typing, and the sealing save publishes', async (t) => {
  const s = await seed(t)
  const page = await s.createDocument('<p>published</p>')
  const published = await s.provider.publishPage({ organizationId: s.organization.id, pageId: page.id })
  const publishedVersionId = published!.publishedVersionId
  for (const body of ['<p>draft one</p>', '<p>draft two</p>']) {
    await s.provider.updatePage(page.id, { ...s.as(s.alice), body, publishOnSave: true, versionIntent: 'autosave' })
  }
  const typing = await s.pageRow(page.id)
  assert.equal(typing.status, 'published')
  assert.equal(typing.publishedVersionId, publishedVersionId, 'readers keep the published text while the owner types')
  const sealed = await s.provider.updatePage(page.id, {
    ...s.as(s.alice), body: '<p>draft two</p>', publishOnSave: true, versionIntent: 'version',
  })
  assert.equal(sealed?.publishedVersion?.body, '<p>draft two</p>', 'leaving the editor publishes the sitting')
  assert.equal(sealed?.status, 'published')
  assert.equal((await s.pageRow(page.id)).openVersionId, null)
  assert.equal((await s.versions(page.id)).length, 2)
})

dbTest('renaming an extracted file keeps its chunks and queues any pending embeddings for the new revision', async t => {
  const s = await seed(t)
  const attachment = await s.prisma.attachment.create({ data: { organizationId: s.organization.id,
    filename: 'notes.txt', mime: 'text/plain', kind: 'file', sizeBytes: 25n, storageKey: 'fixture/notes' } })
  const file = await s.provider.createPage({ ...s.as(s.alice), createdBy: s.alice.id, kind: 'file',
    title: attachment.filename, projectId: s.project.id, spaceId: s.space.id, attachmentId: attachment.id })
  const original = file.latestVersion!
  const row = await s.prisma.knowledgePage.findUniqueOrThrow({ where: { id: file.id } })
  await s.prisma.$transaction(tx => replaceKnowledgePageVersionChunks(tx, {
    page: row, version: { id: original.id, body: 'Text extracted from the file.' },
  }))
  const before = await s.prisma.knowledgePageChunk.findMany({ where: { versionId: original.id } })
  assert.ok(before.length > 0)
  const scheduled: number[] = []
  const provider = createNativeKnowledgeProvider(s.prisma, {
    onVersionChunksReplaced: async (_tx, event) => { scheduled.push(event.draftRevision ?? 0) },
  })
  const renamed = await provider.updatePage(file.id, { ...s.as(s.alice), title: 'Renamed notes.txt' })
  assert.equal(renamed?.latestVersion?.id, original.id)
  assert.equal(renamed?.latestVersion?.draftRevision, 1)
  assert.deepEqual(await s.prisma.knowledgePageChunk.findMany({ where: { versionId: original.id } }), before)
  assert.deepEqual(scheduled, [1])
  await s.prisma.knowledgePageVersion.update({ where: { id: original.id }, data: { draftPinned: true } })
  const moved = await provider.updatePage(file.id, { ...s.as(s.alice), title: 'Pinned notes.txt' })
  assert.notEqual(moved?.latestVersion?.id, original.id)
  assert.equal(moved?.latestVersion?.versionNumber, original.versionNumber)
  const chunks = (versionId: string) => s.prisma.knowledgePageChunk.findMany({
    where: { versionId }, select: { chunkIndex: true, content: true, contentHash: true },
    orderBy: { chunkIndex: 'asc' },
  })
  assert.deepEqual(await chunks(moved!.latestVersion!.id), await chunks(original.id))
  assert.deepEqual(scheduled, [1, 2])
})

dbTest('a file draft releases superseded bytes, keeps a run pin and rejects a stale editor', async (t) => {
  const s = await seed(t)
  const original = await s.markdownAttachment('# Notes')
  const file = await s.provider.createPage({
    ...s.as(s.alice), attachmentId: original, createdBy: s.alice.id, kind: 'file',
    projectId: s.project.id, spaceId: s.space.id, title: 'notes.md',
  })
  const firstId = file.latestVersion!.id
  const opened = await s.provider.addFileVersion({
    ...s.as(s.alice), attachmentId: await s.markdownAttachment('# One'), expectedLatestVersionId: firstId,
    expectedDraftRevision: 0, pageId: file.id,
  })
  assert.equal(opened?.id, firstId)
  assert.equal(opened?.versionNumber, 1)
  assert.equal(opened?.releasedAttachmentId, original)
  const agent = await s.prisma.agent.create({ data: { name: 'Reader', organizationId: s.organization.id } })
  const team = await s.prisma.team.create({ data: { name: 'Drafts', projectId: s.project.id } })
  const channel = await s.prisma.channel.create({ data: { label: 'Drafts', slug: `drafts-${randomUUID()}`,
    organizationId: s.organization.id, projectId: s.project.id, teamId: team.id, visibility: 'public' } })
  const thread = await s.prisma.thread.create({ data: { channelId: channel.id, title: 'Read' } })
  const run = await s.prisma.run.create({ data: { agentId: agent.id, status: 'running', threadId: thread.id } })
  await s.prisma.runCoreDocumentSnapshot.create({ data: { role: 'identity', runId: run.id, versionId: firstId } })
  const edited = await s.provider.addFileVersion({
    ...s.as(s.bob), attachmentId: await s.markdownAttachment('# Two'), expectedLatestVersionId: firstId,
    expectedDraftRevision: 1, pageId: file.id,
  })
  assert.equal(edited?.versionNumber, 1)
  assert.equal(edited?.draftRevision, 2)
  assert.equal(edited?.releasedAttachmentId, null)
  const pinned = await s.prisma.runCoreDocumentSnapshot.findFirstOrThrow({
    where: { runId: run.id }, include: { version: true },
  })
  assert.equal(pinned.version.attachmentId, opened?.attachmentId)
  assert.equal(s.markdown.get(pinned.version.attachmentId!), '# One')
  assert.equal(pinned.version.supersededDraft, true)
  assert.deepEqual((await s.provider.listVersions(file.organizationId, file.id)).map(version => version.id),
    [edited!.id])
  assert.equal((await s.provider.listVersions(file.organizationId, file.id, pinned.version.id))[0]?.attachmentId,
    pinned.version.attachmentId)
  const third = await s.provider.addFileVersion({
    ...s.as(s.alice), attachmentId: await s.markdownAttachment('# Three'), expectedLatestVersionId: edited!.id,
    expectedDraftRevision: 2, pageId: file.id,
  })
  assert.equal(third?.id, edited?.id)
  assert.equal(third?.releasedAttachmentId, edited?.attachmentId)
  await assert.rejects(s.provider.addFileVersion({
    ...s.as(s.alice), attachmentId: await s.markdownAttachment('# Stale'), expectedLatestVersionId: edited!.id,
    expectedDraftRevision: 2, pageId: file.id,
  }), KnowledgeConflictError)
})

dbTest('a streamed run pins a file before its output receipt is written', async (t) => {
  const s = await seed(t)
  const original = await s.markdownAttachment('# Streamed')
  const file = await s.provider.createPage({
    ...s.as(s.alice), attachmentId: original, createdBy: s.alice.id, kind: 'file', retainForRun: true,
    projectId: s.project.id, spaceId: s.space.id, title: 'notes.md',
  })
  const next = await s.provider.addFileVersion({
    ...s.as(s.bob), pageId: file.id, expectedLatestVersionId: file.latestVersion!.id,
    expectedDraftRevision: 0, attachmentId: await s.markdownAttachment('# New'),
  })
  assert.equal(next?.versionNumber, 1)
  assert.equal(next?.draftRevision, 1)
  assert.equal(next?.releasedAttachmentId, null)
  assert.equal((await s.versions(file.id))[0]?.attachmentId, original)
})

dbTest('two file editors with the same draft revision cannot both save', async (t) => {
  const s = await seed(t)
  const file = await s.provider.createPage({
    ...s.as(s.alice), attachmentId: await s.markdownAttachment('# Original'), createdBy: s.alice.id,
    kind: 'file', projectId: s.project.id, spaceId: s.space.id, title: 'notes.md',
  })
  const [first, second] = await Promise.all([s.markdownAttachment('# First'), s.markdownAttachment('# Second')])
  const write = (attachmentId: string) => s.provider.addFileVersion({ ...s.as(s.alice), pageId: file.id, attachmentId,
    expectedLatestVersionId: file.latestVersion!.id, expectedDraftRevision: 0 })
  const results = await Promise.allSettled([write(first), write(second)])
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 1)
  const conflict = results.find(result => result.status === 'rejected')
  assert.ok(conflict?.reason instanceof KnowledgeConflictError)
  assert.equal((await s.versions(file.id))[0]?.draftRevision, 1)
})

dbTest('agent instruction updates preserve every published version and run pin', async (t) => {
  const s = await seed(t)
  const team = await s.prisma.team.create({ data: { name: `collapse-team-${randomUUID()}`, projectId: s.project.id } })
  const agent = await s.prisma.agent.create({
    data: { name: `Core ${randomUUID()}`, organizationId: s.organization.id, projectId: s.project.id, teamId: team.id },
  })
  const home = await s.prisma.knowledgeSpace.create({
    data: { createdBy: agent.id, metadata: { agentDocs: true }, name: `${agent.name} — Documents`,
      organizationId: s.organization.id, ownerAgentId: agent.id, projectId: s.project.id, visibility: 'private' },
  })
  const pages = new Map<'identity' | 'working_rules', string>()
  for (const [role, filename] of [['identity', 'AGENTS.md'], ['working_rules', 'personality.md']] as const) {
    const attachment = await s.prisma.attachment.create({ data: { filename, kind: 'file',
      mime: 'text/markdown; charset=utf-8', organizationId: s.organization.id, sizeBytes: 4n,
      storageKey: `version-collapse/${randomUUID()}` } })
    const page = await s.prisma.knowledgePage.create({ data: { createdBy: agent.id, documentRole: role, kind: 'file',
      organizationId: s.organization.id, projectId: s.project.id, spaceId: home.id, status: 'published', title: filename,
      visibility: 'private' } })
    const version = await s.prisma.knowledgePageVersion.create({ data: {
      attachmentId: attachment.id, authorId: agent.id,
      authorType: 'agent', body: role, pageId: page.id, versionNumber: 1 } })
    await s.prisma.knowledgePage.update({ where: { id: page.id }, data: { publishedVersionId: version.id } })
    await s.prisma.agentCoreDocument.create({ data: { agentId: agent.id, pageId: page.id, role } })
    pages.set(role, page.id)
  }
  await s.prisma.agentCoreDocumentMigration.create({ data: { agentId: agent.id, documentCount: 2,
    organizationId: s.organization.id, sourceHash: randomUUID() } })
  const identityPage = pages.get('identity')!
  const edit = async (text: string) => {
    const attachmentId = await s.prisma.attachment.create({ data: { filename: 'AGENTS.md', kind: 'file',
      mime: 'text/markdown; charset=utf-8', organizationId: s.organization.id, sizeBytes: BigInt(text.length),
      storageKey: `version-collapse/${randomUUID()}` } }).then((row) => row.id)
    s.markdown.set(attachmentId, text)
    const current = await s.pageRow(identityPage)
    const result = await s.provider.updateAgentCoreDocuments!({
      agentId: agent.id, authorId: s.alice.id, authorType: 'user', organizationId: s.organization.id,
      projectId: s.project.id, spaceId: home.id,
      drafts: [{ attachmentId, expectedPublishedVersionId: current.publishedVersionId!, role: 'identity' }],
    })
    assert.equal(result.kind, 'updated')
  }
  await edit('Be brief.')
  const first = await s.versions(identityPage)
  assert.deepEqual(first.map((version) => version.versionNumber), [1, 2], 'the agent’s own version stays history')
  await edit('Be brief and kind.')
  const collapsed = await s.versions(identityPage)
  assert.equal(collapsed.length, 3)
  assert.equal((await s.pageRow(identityPage)).publishedVersionId, collapsed[2]!.id, 'the edit is live at once')

  const channel = await s.prisma.channel.create({ data: { label: 'core', slug: `core-${randomUUID().slice(0, 8)}`,
    organizationId: s.organization.id, projectId: s.project.id, teamId: team.id, visibility: 'public' } })
  const thread = await s.prisma.thread.create({ data: { channelId: channel.id, title: 'general' } })
  const run = await s.prisma.run.create({ data: { agentId: agent.id, status: 'running', threadId: thread.id } })
  await s.prisma.runCoreDocumentSnapshot.create({ data: { role: 'identity', runId: run.id, versionId: collapsed[1]!.id } })
  await edit('Be brief, kind and exact.')
  const afterRun = await s.versions(identityPage)
  assert.equal(afterRun[1]!.id, collapsed[1]!.id, 'the version an admitted run pinned is never replaced')
  assert.equal(afterRun.length, 4)
})

dbTest('the agent page publishes changed instruction saves and retains published bytes', async (t) => {
  const s = await seed(t)
  await s.prisma.organizationMember.create({ data: { organizationId: s.organization.id, role: 'owner', userId: s.alice.id } })
  const agent = await s.prisma.agent.create({ data: {
    name: `Instructions ${randomUUID()}`, organizationId: s.organization.id, ownerUserId: s.alice.id,
    projectId: s.project.id, speakingStyle: 'Warm.', systemPrompt: 'Help.', visibility: 'private',
  } })
  // FileService is the byte authority; this stand-in keeps the bytes in memory and records deletions.
  const deleted: string[] = []
  const files = {
    store: async (input: { body: Readable; filename: string; mime: string; organizationId: string }) => {
      const chunks: Buffer[] = []
      for await (const chunk of input.body) chunks.push(Buffer.from(chunk))
      const text = Buffer.concat(chunks).toString('utf8')
      const attachment = await s.prisma.attachment.create({ data: {
        filename: input.filename, kind: 'file', mime: input.mime, organizationId: input.organizationId,
        sizeBytes: BigInt(text.length), storageKey: `version-collapse/${randomUUID()}`,
      } })
      s.markdown.set(attachment.id, text)
      return { attachment, bytesWritten: text.length }
    },
    openStream: async (attachmentId: string) => {
      const text = s.markdown.get(attachmentId)
      const attachment = await s.prisma.attachment.findUnique({ where: { id: attachmentId } })
      return text === undefined || !attachment ? null : { attachment, stream: Readable.from([Buffer.from(text)]) }
    },
    delete: async (attachmentId: string) => { deleted.push(attachmentId); return true },
  } as unknown as FileService
  const write = (input: { systemPrompt?: string; versionIntent?: 'autosave' | 'version' }) => writeCanonicalAgentCore(
    s.prisma, s.provider, files, {
      actor: { organizationId: s.organization.id, userId: s.alice.id }, agentId: agent.id,
      attribution: {} as never, organizationId: s.organization.id, userId: s.alice.id, ...input,
    },
  )
  const identity = async () => {
    const mapping = await s.prisma.agentCoreDocument.findFirstOrThrow({ where: { agentId: agent.id, role: 'identity' } })
    return { page: await s.pageRow(mapping.pageId), versions: await s.versions(mapping.pageId) }
  }

  await write({ systemPrompt: 'Be brief.', versionIntent: 'autosave' })
  const first = await identity()
  assert.deepEqual(first.versions.map((version) => version.versionNumber), [1, 2])
  assert.equal(first.page.openVersionId, null)
  assert.equal(first.page.publishedVersionId, first.versions[1]!.id, 'the edit is live for the next run')

  await write({ systemPrompt: 'Be brief.', versionIntent: 'autosave' })
  const ids = (versions: { id: string }[]) => versions.map((version) => version.id)
  assert.deepEqual(ids((await identity()).versions), ids(first.versions), 'a field resent unchanged writes nothing')

  const core = await write({ systemPrompt: 'Be brief and kind.', versionIntent: 'autosave' })
  assert.equal(core.systemPrompt, 'Be brief and kind.')
  const collapsed = await identity()
  assert.deepEqual(collapsed.versions.map((version) => version.versionNumber), [1, 2, 3], 'a second blur publishes its own version')
  assert.deepEqual(deleted, [], 'published bytes remain referenced')

  await write({ versionIntent: 'version' })
  assert.equal((await identity()).page.openVersionId, null, 'leaving the Instructions tab seals the sitting')
  await write({ systemPrompt: 'Be brief, kind and exact.', versionIntent: 'autosave' })
  assert.deepEqual((await identity()).versions.map((version) => version.versionNumber), [1, 2, 3, 4])

  // Long instructions save whole: their length is advice on the agent page, never a refusal.
  const long = 'Postupuj pečlivě a vše ověř. '.repeat(1_000)
  const saved = await write({ systemPrompt: long, versionIntent: 'autosave' })
  assert.equal(saved.systemPrompt, long)
  assert.ok(saved.estimatedTokens > agentCoreTokenBudget())
})
