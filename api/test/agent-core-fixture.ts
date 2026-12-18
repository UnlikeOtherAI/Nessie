import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import type { TestContext } from 'node:test'
import { setTimeout as pause } from 'node:timers/promises'
import type { Prisma } from '@prisma/client'
import Fastify from 'fastify'
import { collectStream, createFileService, isAgentAccessibleToActor,
  type Storage } from '@nessie/runtime'
import { createNativeKnowledgeProvider, ensureCanonicalAgentCore } from '@nessie/knowledge'
import { emailReplyFixture } from '../../packages/team-admin/test/email-trigger-reply-fixture.js'
import { registerAgentConfigurationRoutes } from '../src/routes/agent-configuration-routes.js'
import { createKnowledgeAccess } from '../src/routes/knowledge-base-access.js'
import { registerAgentDocumentRoutes } from '../src/routes/agent-documents.js'
import { seedDefaultPolicies } from '../src/services/policy-seed.js'
import { registerKnowledgePageReadRoutes } from '../src/routes/knowledge-page-reads.js'
import { registerKnowledgeBaseFileRoutes } from '../src/routes/knowledge-base-files.js'

// pg_stat_activity can retain a snapshot from before Prisma opened the writer connection.
export const waitForBlockedWriter = async (tx: Prisma.TransactionClient) => {
  const deadline = Date.now() + 2500
  while (Date.now() < deadline) {
    const [row] = await tx.$queryRaw<Array<{ blocked: boolean }>>`SELECT EXISTS (
      SELECT 1 FROM pg_locks WHERE NOT granted AND pg_backend_pid() = ANY(pg_blocking_pids(pid))) AS blocked`
    if (row?.blocked) return
    await pause(15)
  }
  assert.fail('The writer did not wait for the lock')
}

export const fixture = async (t: TestContext, realAccess = false) => {
  const f = await emailReplyFixture(t)
  await f.prisma.project.update({ where: { id: f.project.id }, data: { teamId: f.team.id } })
  const agent = await f.prisma.agent.create({ data: { organizationId: f.org.id, ownerUserId: f.owner.id,
    teamId: f.team.id, projectId: f.project.id, name: 'Researcher', visibility: 'team',
    systemPrompt: 'Use verified sources.', speakingStyle: '' } })
  const channel = await f.prisma.channel.create({ data: { organizationId: f.org.id, projectId: f.project.id,
    teamId: f.team.id, label: 'Sales research', slug: `restore-${randomUUID()}`, visibility: 'public' } })
  await f.prisma.agentBinding.create({ data: { agentId: agent.id, channelId: channel.id } })
  await f.prisma.teamMember.create({ data: { teamId: f.team.id, userId: f.other.id } })
  await f.prisma.$transaction(tx => seedDefaultPolicies(tx, f.org.id, f.owner.id))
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
  const deps = { prisma: f.prisma, fileService: files, knowledgeProvider: provider,
    requireActorContext: () => actor,
    isAgentAccessibleToActor: (viewer: typeof actor, id: string) => realAccess
      ? isAgentAccessibleToActor(f.prisma, viewer, id) : Promise.resolve(id === agent.id),
  } as unknown as Parameters<typeof registerAgentDocumentRoutes>[1]
  registerAgentDocumentRoutes(app, deps)
  registerKnowledgePageReadRoutes(app, deps, createKnowledgeAccess(deps))
  registerKnowledgeBaseFileRoutes(app, deps)
  registerAgentConfigurationRoutes(app, deps, createKnowledgeAccess(deps))
  const body = { role: style.role, pageId: style.pageId, expectedPublishedVersionId: style.versionId }
  const restore = (payload = body) => app.inject({ method: 'POST',
    url: `/api/v1/agents/${agent.id}/core-documents/restore`, payload })
  const read = () => app.inject({ url: `/api/v1/agents/${agent.id}/docs` })
  const editActor = { organizationId: f.org.id, teamId: f.team.id, userId: f.owner.id, sourceActor: f.actor }
  return { ...f, agent, files, storage, provider, input, core, style, version, app, body, restore, read, editActor,
    setActor: (next: typeof actor) => { actor = next } }
}

export const draftFixture = async (t: TestContext, realAccess = false) => {
  const f = await fixture(t, realAccess)
  const { pageId, versionId } = f.style
  await f.prisma.knowledgePageVersion.update({ where: { id: versionId }, data: { versionNumber: 4 } })
  const stored = await f.files.store({ attribution: f.input.attribution, organizationId: f.org.id,
    uploaderId: f.owner.id, filename: 'personality.md', mime: 'text/markdown',
    body: Readable.from([Buffer.from('Draft words')]), scope: { projectId: f.project.id, teamId: f.team.id, spaceId: f.style.spaceId } })
  const draft = await f.provider.addFileVersion({ ...f.input, pageId, attachmentId: stored.attachment.id,
    expectedLatestVersionId: versionId, versionIntent: 'autosave' })
  assert.ok(draft)
  await f.prisma.knowledgePageVersion.update({ where: { id: draft.id }, data: { versionNumber: 9 } })
  const payload = { ...f.body, expectedLatestVersionId: draft.id, action: 'publish_draft' }
  const reconcile = (patch = {}) => f.app.inject({ method: 'POST',
    url: `/api/v1/agents/${f.agent.id}/core-documents/reconcile`, payload: { ...payload, ...patch } })
  const save = () => f.app.inject({ method: 'PUT', url: `/api/v1/agents/${f.agent.id}`,
    payload: { speakingStyle: 'An autosave' } })
  return { ...f, pageId, versionId, draft, save, reconcile }
}
