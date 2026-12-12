import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import { setTimeout as pause } from 'node:timers/promises'
import test, { type TestContext } from 'node:test'
import Fastify from 'fastify'
import { collectStream, createFileService, createUoaHumanAdmission, prepareActorHumanAuthority,
  type Storage } from '@nessie/runtime'
import { CoreDocumentArchivedError, createNativeKnowledgeProvider, ensureCanonicalAgentCore,
  readCanonicalAgentCore, restoreArchivedAgentCoreDocument } from '@nessie/knowledge'
import { emailReplyFixture } from '../../packages/team-admin/test/email-trigger-reply-fixture.js'
import { registerAgentDocumentRoutes } from '../src/routes/agent-documents.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
const fixture = async (t: TestContext) => {
  const f = await emailReplyFixture(t)
  await f.prisma.project.update({ where: { id: f.project.id }, data: { teamId: f.team.id } })
  const agent = await f.prisma.agent.create({ data: { organizationId: f.org.id, ownerUserId: f.owner.id,
    teamId: f.team.id, projectId: f.project.id, name: 'Researcher', visibility: 'team',
    systemPrompt: 'Use verified sources.', speakingStyle: '' } })
  const channel = await f.prisma.channel.create({ data: { organizationId: f.org.id, projectId: f.project.id,
    teamId: f.team.id, label: 'Sales research', slug: `restore-${randomUUID()}`, visibility: 'public' } })
  await f.prisma.agentBinding.create({ data: { agentId: agent.id, channelId: channel.id } })
  await f.prisma.teamMember.create({ data: { teamId: f.team.id, userId: f.other.id } })
  for (const user of [f.owner, f.other]) for (const action of ['read', 'edit'] as const) {
    await f.prisma.policyRule.create({ data: { organizationId: f.org.id, scope: 'organization', scopeId: f.org.id,
      resourceType: 'knowledge_page', action, effect: 'allow', createdBy: f.owner.id,
      bindings: { create: { actorType: 'user', actorId: user.id } } } })
  }
  const blobs = new Map<string, Buffer>()
  const storage: Storage = { put: async (key, bytes) => { blobs.set(key, bytes) },
    get: async key => blobs.get(key) ?? null, delete: async key => { blobs.delete(key) },
    putStream: async (key, input) => { const bytes = await collectStream(input)
      blobs.set(key, bytes); return { bytesWritten: bytes.length } },
    getStream: async key => blobs.has(key) ? Readable.from([blobs.get(key)!]) : null }
  const files = createFileService({ prisma: f.prisma, storage, maxUploadBytes: 1_000_000 })
  const provider = createNativeKnowledgeProvider(f.prisma, {
    readMarkdownAttachment: async (id, org) => (await files.openStream(id, org))?.stream ?? null })
  const input = { agentId: agent.id, organizationId: f.org.id, authorId: f.owner.id,
    authorType: 'user' as const, uploaderId: f.owner.id,
    attribution: { organizationId: f.org.id, actorId: f.owner.id, actorType: 'user' as const } }
  const core = await ensureCanonicalAgentCore(f.prisma, provider, files, input)
  assert.ok(core)
  const style = core.documents.find(document => document.role === 'working_rules')!
  const version = await f.prisma.knowledgePageVersion.findUniqueOrThrow({ where: { id: style.versionId } })
  let actor = f.actor
  const app = Fastify()
  t.after(() => app.close())
  registerAgentDocumentRoutes(app, { prisma: f.prisma, fileService: files, knowledgeProvider: provider,
    requireActorContext: () => actor, isAgentAccessibleToActor: async (_actor, id) => id === agent.id })
  const body = { role: style.role, pageId: style.pageId, expectedPublishedVersionId: style.versionId }
  const restore = (payload = body) => app.inject({ method: 'POST',
    url: `/api/agents/${agent.id}/core-documents/restore`, payload })
  const read = () => app.inject({ url: `/api/agents/${agent.id}/docs` })
  const editActor = { organizationId: f.org.id, teamId: f.team.id, userId: f.owner.id, sourceActor: f.actor }
  return { ...f, agent, files, provider, input, core, style, version, app, body, restore, read, editActor,
    setActor: (next: typeof actor) => { actor = next } }
}

dbTest('an archived required source is read-only until an explicit, idempotent human restore preserves its history', async t => {
  const f = await fixture(t)
  await f.files.delete(f.version.attachmentId!, f.org.id, f.input.attribution)
  await f.prisma.knowledgePage.update({ where: { id: f.style.pageId }, data: { status: 'archived' } })
  const run = await f.prisma.run.create({ data: { agentId: f.agent.id, threadId: f.thread.id, status: 'running' } })
  const snapshot = { id: randomUUID(), versionId: f.version.id, role: 'working_rules', createdAt: new Date().toISOString() }
  await f.prisma.run.update({ where: { id: run.id }, data: {
    coreDocumentSnapshots: [snapshot], coreDocumentVersionIds: [f.version.id] } })
  const before = await f.prisma.knowledgePage.findUniqueOrThrow({ where: { id: f.style.pageId } })
  const oldVersions = await f.prisma.knowledgePageVersion.findMany({ where: { pageId: f.style.pageId } })
  const attachments = await f.prisma.attachment.count({ where: { organizationId: f.org.id } })
  const opening = t.mock.method(f.files, 'openStream')
  await assert.rejects(ensureCanonicalAgentCore(f.prisma, f.provider, f.files, f.input), CoreDocumentArchivedError)
  await assert.rejects(readCanonicalAgentCore(f.prisma, f.files, f.input), CoreDocumentArchivedError)
  const read = await f.read()
  assert.equal(read.statusCode, 200, read.body)
  assert.deepEqual(read.json().data.core, { state: 'restore_required', canRestore: true,
    files: [{ filename: 'personality.md', role: 'working_rules', pageId: f.style.pageId, versionId: f.version.id }] })
  assert.equal(read.json().data.coreDocuments, undefined)
  assert.equal(opening.mock.callCount(), 0, 'archive detection opens neither approved source')
  opening.mock.restore()
  assert.deepEqual(await f.prisma.knowledgePage.findUniqueOrThrow({ where: { id: f.style.pageId } }), before)
  assert.deepEqual(await f.prisma.knowledgePageVersion.findMany({ where: { pageId: f.style.pageId } }), oldVersions)
  assert.equal(await f.prisma.attachment.count({ where: { organizationId: f.org.id } }), attachments)
  const stale = await f.restore({ ...f.body, expectedPublishedVersionId: randomUUID() })
  assert.equal(stale.statusCode, 409, stale.body)
  const restored = await Promise.all([f.restore(), f.restore()])
  assert.deepEqual(restored.map(response => response.statusCode), [204, 204])
  const current = await f.prisma.knowledgePage.findUniqueOrThrow({ where: { id: f.style.pageId } })
  assert.equal(current.status, 'published')
  assert.equal(current.revision, before.revision + 1)
  assert.equal(current.publishedVersionId, before.publishedVersionId)
  assert.deepEqual(await f.prisma.knowledgePageVersion.findMany({ where: { pageId: f.style.pageId } }), oldVersions,
    'the restore action neither rewrites versions nor reconstructs source bytes')
  const loaded = await f.read()
  assert.equal(loaded.statusCode, 200, loaded.body)
  assert.equal(loaded.json().data.core.state, 'active')
  assert.equal(loaded.json().data.coreDocuments.find((row: { role: string }) => row.role === 'working_rules').markdown, '')
  assert.equal(await f.prisma.knowledgePageVersion.count({ where: { pageId: f.style.pageId } }), 2,
    'only the subsequent normal read repairs the provably empty source')
  assert.deepEqual((await f.prisma.run.findUniqueOrThrow({ where: { id: run.id }, select: { coreDocumentSnapshots: true } })).coreDocumentSnapshots, [snapshot])
})

dbTest('restore keeps original human authority, current team membership, exact role and retained-page boundaries', async t => {
  const f = await fixture(t)
  await f.prisma.knowledgePage.update({ where: { id: f.style.pageId }, data: { status: 'archived' } })
  const denied = await prepareActorHumanAuthority(createUoaHumanAdmission(f.prisma), {
    actor: { actorId: f.other.id, actorType: 'user', roles: [] },
    tenant: { organizationId: f.org.id, teamId: f.team.id }, actionContext: { requestId: randomUUID() } })
  assert.equal(denied.decision.status, 'allowed')
  f.setActor(denied.actorContext!)
  const view = await f.read()
  assert.equal(view.statusCode, 200, view.body)
  assert.equal(view.json().data.core.canRestore, false)
  assert.equal((await f.restore()).statusCode, 403, 'another member cannot repair a person-owned agent')
  f.setActor(f.actor)
  assert.equal((await f.restore({ ...f.body, role: 'identity' })).statusCode, 409)
  const member = await f.prisma.organizationMember.findUniqueOrThrow({ where: {
    organizationId_userId: { organizationId: f.org.id, userId: f.owner.id } } })
  await f.prisma.organizationMember.update({ where: { id: member.id }, data: { deactivatedAt: new Date() } })
  assert.equal((await f.restore()).statusCode, 403, 'the original prepared receipt cannot defeat revocation')
  await f.prisma.organizationMember.update({ where: { id: member.id }, data: { deactivatedAt: null } })
  let racingRestore: ReturnType<typeof f.restore> | undefined
  try {
    await f.prisma.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${f.agent.id}), hashtext('agent_core_migration'))`
      const [holder] = await tx.$queryRaw<Array<{ pid: number }>>`SELECT pg_backend_pid() AS pid`
      racingRestore = f.restore()
      // Fastify's thenable injection starts on await/then, not construction.
      void racingRestore.then(() => undefined)
      let blocked = false
      const deadline = Date.now() + 5_000
      while (!blocked && Date.now() < deadline) {
        const [row] = await tx.$queryRaw<Array<{ blocked: boolean }>>`SELECT EXISTS (
          SELECT 1 FROM pg_stat_activity WHERE ${holder!.pid}::integer = ANY(pg_blocking_pids(pid))) AS blocked`
        blocked = row!.blocked
        if (!blocked) await pause(20)
      }
      assert.equal(blocked, true, 'restore passed preflight and is waiting on the canonical source lock')
      await tx.organizationMember.update({ where: { id: member.id }, data: { deactivatedAt: new Date() } })
    }, { timeout: 15_000 })
  } finally { await racingRestore }
  assert.equal((await racingRestore)!.statusCode, 403, 'authority lost while waiting is refused under the lock')
  assert.equal((await f.prisma.knowledgePage.findUniqueOrThrow({ where: { id: f.style.pageId } })).status, 'archived')
  await f.prisma.organizationMember.update({ where: { id: member.id }, data: { deactivatedAt: null } })
  await f.prisma.knowledgePage.update({ where: { id: f.style.pageId }, data: { deletedAt: new Date() } })
  await assert.rejects(restoreArchivedAgentCoreDocument(f.prisma, { ...f.body,
    agentId: f.agent.id, organizationId: f.org.id, actor: f.editActor }), /instructions were removed/)
  assert.equal((await f.prisma.knowledgePage.findUniqueOrThrow({ where: { id: f.style.pageId } })).status, 'archived')
})

dbTest('the restore-required response retains exact published-version disclosure restrictions', async t => {
  const f = await fixture(t)
  await f.prisma.knowledgePage.update({ where: { id: f.style.pageId }, data: { status: 'archived' } })
  const privateChannel = await f.prisma.channel.create({ data: { organizationId: f.org.id,
    projectId: f.project.id, teamId: f.team.id, label: 'Private source', slug: `private-${randomUUID()}`,
    visibility: 'private' } })
  await f.prisma.knowledgePageVersionDisclosureSource.create({ data: { versionId: f.version.id,
    organizationId: f.org.id, sourceChannelId: privateChannel.id, sourceAuthorUserId: f.other.id } })
  const response = await f.read()
  assert.equal(response.statusCode, 200, response.body)
  assert.deepEqual(response.json().data, { space: { canRead: false } },
    'role names and page/version references never escape through the repair state')
})
