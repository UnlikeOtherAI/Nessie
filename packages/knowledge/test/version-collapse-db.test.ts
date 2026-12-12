import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import type { FileService } from '@nessie/runtime'

import { agentCoreTokenBudget, writeCanonicalAgentCore } from '../src/agent-core-write.js'

import { KnowledgeConflictError } from '../src/errors.js'
import { createNativeKnowledgeProvider } from '../src/native-provider.js'
import { KnowledgePageRevisionConflictError } from '../src/types.js'

/**
 * Editors that mint versions autosave as the person types, and a version is
 * minted when they publish, leave, or stop for ten minutes — never per save
 * (docs/standards/design-system.md → "Settings save as they change";
 * `src/version-collapse.ts`). Every decision here is read from stored rows,
 * so a second API replica would reach the same one.
 */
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
    where: { pageId }, orderBy: { versionNumber: 'asc' },
    select: { attachmentId: true, authorId: true, body: true, id: true, versionNumber: true },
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

dbTest('autosaves collapse into one open version, and an explicit version seals it', async (t) => {
  const s = await seed(t)
  const page = await s.createDocument('<p>one</p>')
  const first = await s.provider.updatePage(page.id, {
    ...s.as(s.alice), body: '<p>two</p>', expectedRevision: 0, versionIntent: 'autosave',
  })
  assert.equal(first?.revision, 1)
  const opened = await s.versions(page.id)
  assert.deepEqual(opened.map((version) => version.versionNumber), [1, 2], 'the first autosave opens a version')
  assert.equal((await s.pageRow(page.id)).openVersionId, opened[1]!.id)

  const second = await s.provider.updatePage(page.id, {
    ...s.as(s.alice), body: '<p>three</p>', expectedRevision: 1, versionIntent: 'autosave',
  })
  const collapsed = await s.versions(page.id)
  assert.deepEqual(collapsed.map((version) => [version.versionNumber, version.body]), [[1, '<p>one</p>'], [2, '<p>three</p>']],
    'a later autosave replaces the open version instead of following it')
  assert.notEqual(collapsed[1]!.id, opened[1]!.id, 'a reader that pinned the replaced version fails closed')
  assert.equal(second?.latestVersion?.id, collapsed[1]!.id)
  assert.equal(second?.revision, 2, 'the If-Match revision still advances per save')

  const unchanged = await s.provider.updatePage(page.id, {
    ...s.as(s.alice), body: '<p>three</p>', expectedRevision: 2, labels: [], title: 'Runbook', versionIntent: 'autosave',
  })
  assert.equal(unchanged?.revision, 2, 'resending what the page holds writes nothing')
  assert.equal((await s.versions(page.id))[1]!.id, collapsed[1]!.id)

  await s.provider.updatePage(page.id, { ...s.as(s.alice), body: '<p>three</p>', versionIntent: 'version' })
  assert.equal((await s.pageRow(page.id)).openVersionId, null, 'leaving the editor seals the open version')
  assert.equal((await s.pageRow(page.id)).revision, 2, 'sealing alone moves no revision an open editor holds')
  await s.provider.updatePage(page.id, { ...s.as(s.alice), body: '<p>four</p>', versionIntent: 'autosave' })
  assert.deepEqual((await s.versions(page.id)).map((version) => version.versionNumber), [1, 2, 3],
    'the next autosave after a seal starts a new version')

  await s.provider.updatePage(page.id, {
    ...s.as(s.alice), body: '<p>four</p>', changeComment: 'Before the rewrite', versionIntent: 'version',
  })
  const named = await s.prisma.knowledgePageVersion.findMany({ where: { pageId: page.id }, orderBy: { versionNumber: 'asc' } })
  assert.deepEqual(named.map((version) => [version.versionNumber, version.changeComment]),
    [[1, null], [2, null], [3, 'Before the rewrite']], 'naming a version writes its comment onto the open one and seals it')

  await assert.rejects(
    s.provider.updatePage(page.id, { ...s.as(s.alice), body: '<p>stale</p>', expectedRevision: 1, versionIntent: 'autosave' }),
    (error: unknown) => error instanceof KnowledgePageRevisionConflictError && error.currentRevision === 4,
    'a stale autosave is refused with the live revision so the editor reloads',
  )
})

dbTest('ten quiet minutes close the open version, read from its stored timestamp', async (t) => {
  const s = await seed(t)
  const page = await s.createDocument('<p>start</p>')
  await s.provider.updatePage(page.id, { ...s.as(s.alice), body: '<p>morning</p>', versionIntent: 'autosave' })
  const open = (await s.versions(page.id))[1]!
  await s.prisma.knowledgePageVersion.update({
    where: { id: open.id }, data: { createdAt: new Date(Date.now() - 11 * 60_000) },
  })
  await s.provider.updatePage(page.id, { ...s.as(s.alice), body: '<p>after lunch</p>', versionIntent: 'autosave' })
  const after = await s.versions(page.id)
  assert.deepEqual(after.map((version) => version.body), ['<p>start</p>', '<p>morning</p>', '<p>after lunch</p>'],
    'the morning stays a version once the person stopped for ten minutes')
  assert.equal(after[1]!.id, open.id)
})

dbTest('another writer, an agent tool or a pin keeps the open version as history', async (t) => {
  const s = await seed(t)
  const page = await s.createDocument('<p>v1</p>')
  await s.provider.updatePage(page.id, { ...s.as(s.alice), body: '<p>alice</p>', versionIntent: 'autosave' })
  await s.provider.updatePage(page.id, { ...s.as(s.bob), body: '<p>bob</p>', versionIntent: 'autosave' })
  await s.provider.updatePage(page.id, { ...s.as(s.alice), body: '<p>alice again</p>', versionIntent: 'autosave' })
  assert.deepEqual((await s.versions(page.id)).map((version) => version.body),
    ['<p>v1</p>', '<p>alice</p>', '<p>bob</p>', '<p>alice again</p>'], 'nobody collapses into somebody else’s version')

  await s.provider.updatePage(page.id, { ...s.as(s.alice), body: '<p>tool</p>' })
  assert.equal((await s.pageRow(page.id)).openVersionId, null, 'a write without an intent is its own sealed version')
  await s.provider.updatePage(page.id, { ...s.as(s.alice), body: '<p>typing</p>', versionIntent: 'autosave' })
  const typing = (await s.versions(page.id)).at(-1)!
  await s.prisma.knowledgePageVersion.update({
    where: { id: typing.id },
    data: {
      evidence: [{ id: randomUUID(), sourceId: randomUUID(), sourceType: 'message', createdAt: new Date().toISOString() }],
    },
  })
  await s.provider.updatePage(page.id, { ...s.as(s.alice), body: '<p>still typing</p>', versionIntent: 'autosave' })
  const pinned = await s.versions(page.id)
  assert.equal(pinned.at(-2)!.id, typing.id, 'a version something names by id is never replaced')
  assert.equal(pinned.at(-1)!.body, '<p>still typing</p>')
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

dbTest('Markdown file autosaves collapse, keep the base-version guard and release replaced bytes', async (t) => {
  const s = await seed(t)
  const original = await s.markdownAttachment('# Notes\n')
  const file = await s.provider.createPage({
    ...s.as(s.alice), attachmentId: original, createdBy: s.alice.id, kind: 'file',
    projectId: s.project.id, spaceId: s.space.id, title: 'notes.md',
  })
  const firstId = file.latestVersion!.id
  const opened = await s.provider.addFileVersion({
    ...s.as(s.alice), attachmentId: await s.markdownAttachment('# Notes\n\nOne'), expectedLatestVersionId: firstId,
    pageId: file.id, versionIntent: 'autosave',
  })
  assert.equal(opened?.versionNumber, 2)
  assert.equal(opened?.releasedAttachmentId, null)
  const nextBytes = await s.markdownAttachment('# Notes\n\nOne two')
  const collapsed = await s.provider.addFileVersion({
    ...s.as(s.alice), attachmentId: nextBytes, expectedLatestVersionId: opened!.id,
    pageId: file.id, versionIntent: 'autosave',
  })
  assert.equal(collapsed?.versionNumber, 2, 'the autosave replaced the open file version')
  assert.equal(collapsed?.releasedAttachmentId, opened?.attachmentId, 'the replaced bytes are handed back for deletion')
  await assert.rejects(
    s.provider.addFileVersion({
      ...s.as(s.alice), attachmentId: await s.markdownAttachment('# Stale'), expectedLatestVersionId: opened!.id,
      pageId: file.id, versionIntent: 'autosave',
    }),
    (error: unknown) => error instanceof KnowledgeConflictError,
    'an editor holding the replaced version id is refused, never merged',
  )
  const sameBytes = await s.markdownAttachment('# Notes\n\nOne two')
  const sealed = await s.provider.addFileVersion({
    ...s.as(s.alice), attachmentId: sameBytes, expectedLatestVersionId: collapsed!.id,
    pageId: file.id, versionIntent: 'version',
  })
  assert.equal(sealed?.id, collapsed?.id, 'leaving with nothing new writes no version')
  assert.equal(sealed?.releasedAttachmentId, sameBytes, 'the unused upload is released')
  assert.equal((await s.pageRow(file.id)).openVersionId, null)
  assert.deepEqual((await s.versions(file.id)).map((version) => version.versionNumber), [1, 2])
})

dbTest('agent instruction autosaves collapse into the published version unless a run pinned it', async (t) => {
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
  await s.prisma.operationReceipt.create({ data: {
    scopeKind: 'agent_core_document_migration', scopeId: 'agent', operationKey: agent.id, id: randomUUID(),
    organizationId: s.organization.id, inputHash: randomUUID(), payload: { documentCount: 2, migratedAt: new Date().toISOString() },
  } })
  const identityPage = pages.get('identity')!
  const edit = async (text: string) => {
    const attachmentId = await s.prisma.attachment.create({ data: { filename: 'AGENTS.md', kind: 'file',
      mime: 'text/markdown; charset=utf-8', organizationId: s.organization.id, sizeBytes: BigInt(text.length),
      storageKey: `version-collapse/${randomUUID()}` } }).then((row) => row.id)
    s.markdown.set(attachmentId, text)
    const current = await s.pageRow(identityPage)
    const result = await s.provider.updateAgentCoreDocuments!({
      agentId: agent.id, authorId: s.alice.id, authorType: 'user', organizationId: s.organization.id,
      projectId: s.project.id, spaceId: home.id, versionIntent: 'autosave',
      drafts: [{ attachmentId, expectedPublishedVersionId: current.publishedVersionId!, role: 'identity' }],
    })
    assert.equal(result.kind, 'updated')
    return result.kind === 'updated' ? result.releasedAttachmentIds ?? [] : []
  }
  assert.deepEqual(await edit('Be brief.'), [])
  const first = await s.versions(identityPage)
  assert.deepEqual(first.map((version) => version.versionNumber), [1, 2], 'the agent’s own version stays history')
  assert.deepEqual(await edit('Be brief and kind.'), [first[1]!.attachmentId], 'a second blur replaces the first')
  const collapsed = await s.versions(identityPage)
  assert.equal(collapsed.length, 2)
  assert.equal((await s.pageRow(identityPage)).publishedVersionId, collapsed[1]!.id, 'the edit is live at once')

  const channel = await s.prisma.channel.create({ data: { label: 'core', slug: `core-${randomUUID().slice(0, 8)}`,
    organizationId: s.organization.id, projectId: s.project.id, teamId: team.id, visibility: 'public' } })
  const thread = await s.prisma.thread.create({ data: { channelId: channel.id, title: 'general' } })
  const run = await s.prisma.run.create({ data: { agentId: agent.id, status: 'running', threadId: thread.id } })
  await s.prisma.run.update({
    where: { id: run.id },
    data: {
      coreDocumentSnapshots: [{ id: randomUUID(), role: 'identity', versionId: collapsed[1]!.id, createdAt: new Date().toISOString() }],
      coreDocumentVersionIds: [collapsed[1]!.id],
    },
  })
  assert.deepEqual(await edit('Be brief, kind and exact.'), [])
  const afterRun = await s.versions(identityPage)
  assert.equal(afterRun[1]!.id, collapsed[1]!.id, 'the version an admitted run pinned is never replaced')
  assert.equal(afterRun.length, 3)
})

dbTest('the agent page’s instruction saves collapse per sitting, skip unchanged fields and seal on leaving', async (t) => {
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
  assert.equal(first.page.openVersionId, first.versions[1]!.id)
  assert.equal(first.page.publishedVersionId, first.versions[1]!.id, 'the edit is live for the next run')

  await write({ systemPrompt: 'Be brief.', versionIntent: 'autosave' })
  const ids = (versions: { id: string }[]) => versions.map((version) => version.id)
  assert.deepEqual(ids((await identity()).versions), ids(first.versions), 'a field resent unchanged writes nothing')

  const core = await write({ systemPrompt: 'Be brief and kind.', versionIntent: 'autosave' })
  assert.equal(core.systemPrompt, 'Be brief and kind.')
  const collapsed = await identity()
  assert.deepEqual(collapsed.versions.map((version) => version.versionNumber), [1, 2], 'a second blur is the same version')
  assert.deepEqual(deleted, [first.versions[1]!.attachmentId], 'the replaced bytes leave through FileService')

  await write({ versionIntent: 'version' })
  assert.equal((await identity()).page.openVersionId, null, 'leaving the Instructions tab seals the sitting')
  await write({ systemPrompt: 'Be brief, kind and exact.', versionIntent: 'autosave' })
  assert.deepEqual((await identity()).versions.map((version) => version.versionNumber), [1, 2, 3])

  // Long instructions save whole: their length is advice on the agent page, never a refusal.
  const long = 'Postupuj pečlivě a vše ověř. '.repeat(1_000)
  const saved = await write({ systemPrompt: long, versionIntent: 'autosave' })
  assert.equal(saved.systemPrompt, long)
  assert.ok(saved.estimatedTokens > agentCoreTokenBudget())
})
