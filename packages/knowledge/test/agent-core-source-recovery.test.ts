import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import test, { type TestContext } from 'node:test'
import { PrismaClient } from '@prisma/client'
import { collectStream, createFileService, ReferencedAttachmentError, type Storage } from '@nessie/runtime'
import { createNativeKnowledgeProvider } from '../src/native-provider.js'
import { ensureCanonicalAgentCore, readCanonicalAgentCore } from '../src/agent-core-write.js'
import { createSpreadsheetPage, createSpreadsheetService, createSpreadsheetSnapshot } from '../src/spreadsheet/index.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

const fixture = async (t: TestContext) => {
  const prisma = new PrismaClient()
  const org = await prisma.organization.create({ data: { name: `Core recovery ${randomUUID()}` } })
  t.after(async () => {
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.$disconnect()
  })
  const project = await prisma.project.create({ data: { organizationId: org.id, name: 'Research' } })
  const team = await prisma.team.create({ data: { name: 'Research', projectId: project.id } })
  const agent = await prisma.agent.create({ data: { organizationId: org.id, projectId: project.id,
    teamId: team.id, name: 'Investigator', systemPrompt: 'Use verified sources.', speakingStyle: '' } })
  const blobs = new Map<string, Buffer>()
  const storage: Storage = {
    put: async (key, bytes) => { blobs.set(key, bytes) },
    get: async key => blobs.get(key) ?? null,
    delete: async key => { blobs.delete(key) },
    putStream: async (key, input) => {
      const bytes = await collectStream(input)
      blobs.set(key, bytes)
      return { bytesWritten: bytes.length }
    },
    getStream: async key => blobs.has(key) ? Readable.from([blobs.get(key)!]) : null,
  }
  const files = createFileService({ prisma, storage, maxUploadBytes: 1_000_000 })
  const provider = createNativeKnowledgeProvider(prisma, {
    readMarkdownAttachment: async (id, organizationId) => (await files.openStream(id, organizationId))?.stream ?? null,
  })
  const input = { agentId: agent.id, organizationId: org.id, authorId: agent.id,
    authorType: 'agent' as const, uploaderId: null,
    attribution: { actorId: agent.id, actorType: 'agent' as const, organizationId: org.id, agentId: agent.id } }
  const initial = await ensureCanonicalAgentCore(prisma, provider, files, input)
  assert.ok(initial)
  const empty = initial.documents.find(document => document.role === 'working_rules')!
  const version = await prisma.knowledgePageVersion.findUniqueOrThrow({ where: { id: empty.versionId } })
  assert.ok(version.attachmentId)
  const loseBytes = async (attachmentId: string) => {
    const attachment = await prisma.attachment.findFirstOrThrow({
      where: { id: attachmentId, organizationId: org.id }, select: { storageKey: true },
    })
    await storage.delete(attachment.storageKey)
  }
  return { prisma, org, project, team, agent, files, provider, input, initial, empty, version, loseBytes, storage }
}

dbTest('a missing empty instruction is restored exactly as a new canonical version with its lineage', async t => {
  const f = await fixture(t)
  const channel = await f.prisma.channel.create({ data: { label: 'Research', slug: `core-${randomUUID()}`,
    organizationId: f.org.id, projectId: f.project.id, teamId: f.team.id, visibility: 'public' } })
  const thread = await f.prisma.thread.create({ data: { channelId: channel.id } })
  const run = await f.prisma.run.create({ data: { agentId: f.agent.id, threadId: thread.id, status: 'running' } })
  const pinned = await f.prisma.runCoreDocumentSnapshot.create({ data: {
    role: 'working_rules', runId: run.id, versionId: f.version.id } })
  await f.prisma.knowledgePageVersionBasisScope.create({ data: { organizationId: f.org.id,
    versionId: f.version.id, scopeType: 'project', scopeId: f.project.id } })
  await assert.rejects(f.files.delete(f.version.attachmentId!, f.org.id, f.input.attribution),
    ReferencedAttachmentError)
  await f.loseBytes(f.version.attachmentId!)
  await ensureCanonicalAgentCore(f.prisma, f.provider, f.files, { ...f.input, provisionOnly: true })
  const restored = await readCanonicalAgentCore(f.prisma, f.files, f.input)
  assert.equal(restored?.systemPrompt, 'Use verified sources.')
  assert.equal(restored?.speakingStyle, '')
  const repaired = restored!.documents.find(document => document.role === 'working_rules')!
  assert.equal(repaired.pageId, f.empty.pageId, 'recovery keeps the typed page identity')
  assert.equal(repaired.versionNumber, 2)
  assert.notEqual(repaired.versionId, f.version.id)
  assert.deepEqual(repaired.basisScopes, [{ scopeType: 'project', scopeId: f.project.id }])
  const retained = await f.prisma.knowledgePageVersion.findUniqueOrThrow({ where: { id: f.version.id } })
  assert.equal(retained.attachmentId, f.version.attachmentId, 'broken history is retained as evidence')
  assert.deepEqual(await f.prisma.runCoreDocumentSnapshot.findUnique({ where: { id: pinned.id } }), pinned,
    'existing admitted runs keep their exact old snapshot')
  const current = await f.prisma.knowledgePageVersion.findUniqueOrThrow({ where: { id: repaired.versionId } })
  assert.equal(current.sourceContentHash, retained.sourceContentHash)
  assert.equal((await f.prisma.attachment.findUniqueOrThrow({ where: { id: current.attachmentId! } })).sizeBytes, 0n)
  await ensureCanonicalAgentCore(f.prisma, f.provider, f.files, { ...f.input, provisionOnly: true })
  assert.equal(await f.prisma.knowledgePageVersion.count({ where: { pageId: f.empty.pageId } }), 2)
})

dbTest('a missing nonempty instruction is never reconstructed from its rendered body', async t => {
  const f = await fixture(t)
  const identity = f.initial.documents.find(document => document.role === 'identity')!
  const source = await f.prisma.knowledgePageVersion.findUniqueOrThrow({ where: { id: identity.versionId } })
  await f.loseBytes(source.attachmentId!)
  await ensureCanonicalAgentCore(f.prisma, f.provider, f.files, { ...f.input, provisionOnly: true })
  await assert.rejects(readCanonicalAgentCore(f.prisma, f.files, f.input), /Markdown attachment bytes not found/)
  assert.equal(await f.prisma.knowledgePageVersion.count({ where: { pageId: identity.pageId } }), 1)
})

dbTest('a storage outage cannot publish replacement instructions and a healthy retry stays unchanged', async t => {
  const f = await fixture(t)
  const getStream = f.storage.getStream
  f.storage.getStream = async () => { throw new Error('Fixture storage unavailable') }
  await assert.rejects(ensureCanonicalAgentCore(f.prisma, f.provider, f.files, { ...f.input, provisionOnly: true }),
    /Fixture storage unavailable/)
  assert.equal(await f.prisma.knowledgePageVersion.count({ where: { pageId: f.empty.pageId } }), 1)
  assert.equal(await f.prisma.attachment.count({ where: { organizationId: f.org.id } }), 2)
  f.storage.getStream = getStream
  await ensureCanonicalAgentCore(f.prisma, f.provider, f.files, { ...f.input, provisionOnly: true })
  assert.equal(await f.prisma.knowledgePageVersion.count({ where: { pageId: f.empty.pageId } }), 1)
  assert.equal((await readCanonicalAgentCore(f.prisma, f.files, f.input))?.speakingStyle, '')
})

dbTest('a concurrent instruction edit wins over stale empty-source recovery without leaked uploads', async t => {
  const f = await fixture(t)
  await f.loseBytes(f.version.attachmentId!)
  const update = f.provider.updateAgentCoreDocuments!.bind(f.provider)
  f.provider.updateAgentCoreDocuments = async input => {
    const newer = await f.files.store({ attribution: f.input.attribution, organizationId: f.org.id,
      uploaderId: null, filename: 'personality.md', mime: 'text/markdown',
      body: Readable.from(['Be concise.']), scope: { projectId: f.project.id, spaceId: f.empty.spaceId } })
    const edited = await update({ ...input, drafts: [{ attachmentId: newer.attachment.id,
      role: 'working_rules', expectedPublishedVersionId: f.version.id }] })
    assert.equal(edited.kind, 'updated')
    return update(input)
  }
  const current = await ensureCanonicalAgentCore(f.prisma, f.provider, f.files, f.input)
  assert.equal(current?.speakingStyle, 'Be concise.')
  assert.equal(await f.prisma.attachment.count({ where: { organizationId: f.org.id } }), 3,
    'the original missing object retains its historical attachment row; the stale upload is removed')
})

dbTest('a lost publication acknowledgement never cleans up a source its committed version owns', async t => {
  const f = await fixture(t)
  await f.loseBytes(f.version.attachmentId!)
  const update = f.provider.updateAgentCoreDocuments!.bind(f.provider)
  f.provider.updateAgentCoreDocuments = async input => {
    const published = await update(input)
    assert.equal(published.kind, 'updated')
    throw new Error('Publication acknowledgement was lost')
  }
  await assert.rejects(ensureCanonicalAgentCore(f.prisma, f.provider, f.files, f.input), /acknowledgement was lost/)
  const current = await readCanonicalAgentCore(f.prisma, f.files, f.input)
  assert.equal(current?.speakingStyle, '')
  assert.equal(current?.documents.find(document => document.role === 'working_rules')?.versionNumber, 2)
  assert.equal(await f.prisma.attachment.count({ where: { organizationId: f.org.id } }), 3)
})

dbTest('normal attachment deletion preserves saved version sources while ordinary drawer files remain removable', async t => {
  const f = await fixture(t)
  await assert.rejects(f.files.delete(f.version.attachmentId!, f.org.id, f.input.attribution,
    undefined, { onlyUnreferenced: true }), ReferencedAttachmentError)
  assert.ok(await f.files.openStream(f.version.attachmentId!, f.org.id))
  const drawer = await f.files.store({ attribution: f.input.attribution, organizationId: f.org.id,
    uploaderId: null, knowledgePageId: f.empty.pageId, filename: 'notes.txt', mime: 'text/plain',
    body: Readable.from(['Notes']), scope: { projectId: f.project.id, spaceId: f.empty.spaceId } })
  assert.equal(await f.files.delete(drawer.attachment.id, f.org.id, f.input.attribution,
    undefined, { onlyUnreferenced: true }), true)
  assert.equal(await f.files.openStream(drawer.attachment.id, f.org.id), null)
  const receipt = await f.prisma.attachmentDeletionReceipt.findUniqueOrThrow({
    where: { attachmentId: drawer.attachment.id },
  })
  assert.ok(receipt.completedAt)
  assert.equal(await f.files.delete(drawer.attachment.id, f.org.id, f.input.attribution,
    undefined, { onlyUnreferenced: true }), true, 'a completed deletion replays its durable acknowledgement')
  assert.deepEqual(await f.prisma.attachmentDeletionReceipt.findUnique({
    where: { attachmentId: drawer.attachment.id },
  }), receipt, 'replay does not claim or settle another deletion')
  assert.equal(await f.files.delete(randomUUID(), f.org.id, f.input.attribution), false)
})

dbTest('spreadsheet snapshot rollback retains a committed source after a lost or empty acknowledgement', async t => {
  const f = await fixture(t)
  for (const acknowledgement of ['lost', 'empty']) {
    const service = createSpreadsheetService({ prisma: f.prisma, fileService: f.files,
      createPage: input => f.provider.createPage(input),
      addFileVersion: async input => {
        const version = await f.provider.addFileVersion(input)
        assert.ok(version)
        if (acknowledgement === 'lost') throw new Error('Snapshot acknowledgement was lost')
        return null
      } })
    const page = await createSpreadsheetPage(service, { organizationId: f.org.id,
      projectId: f.project.id, spaceId: f.empty.spaceId, title: `Research ${acknowledgement}`,
      authorId: f.agent.id, authorType: 'agent', createdBy: f.agent.id })
    await assert.rejects(createSpreadsheetSnapshot(service, { organizationId: f.org.id,
      pageId: page.id, actor: { type: 'agent', id: f.agent.id, displayName: null },
      attribution: f.input.attribution, reason: 'named', changeComment: 'Verified research' }),
    acknowledgement === 'lost' ? /acknowledgement was lost/ : /version could not be written/)
    const saved = await f.prisma.knowledgePageVersion.findFirstOrThrow({
      where: { pageId: page.id, attachmentId: { not: null } },
    })
    assert.ok(saved.attachmentId)
    const source = await f.files.openStream(saved.attachmentId, f.org.id)
    assert.ok(source, 'the committed version keeps its downloadable source')
    assert.ok((await collectStream(source.stream)).length > 0)
  }
})
