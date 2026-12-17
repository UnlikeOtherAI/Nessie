import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify, { type FastifyReply } from 'fastify'
import pg from 'pg'
import { updateAgentRecord } from '../../packages/team-admin/src/agent-update.js'
import { ensureAgentDocsSpace } from '@nessie/knowledge'
import { createFileService, getStorage, ReferencedAttachmentError } from '@nessie/runtime'
import { emailReplyFixture } from '../../packages/team-admin/test/email-trigger-reply-fixture.js'
import { registerKnowledgeBaseAttachmentRoutes } from '../src/routes/knowledge-base-attachments.js'
import { registerUploadRoutes } from '../src/routes/uploads.js'
import { registerKnowledgeBaseFileRoutes } from '../src/routes/knowledge-base-files.js'
import type { KnowledgeRouteDeps } from '../src/routes/knowledge-base-access.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

test('the file route owner retains the streamed content doorway and its authentication gate', async t => {
  const app = Fastify()
  t.after(() => app.close())
  registerKnowledgeBaseFileRoutes(app, { prisma: {}, fileService: {},
    requireActorContext: (_request: unknown, reply: FastifyReply) => {
      reply.code(401).send({ error: { code: 'AUTH_REQUIRED', message: 'Sign in' } })
      return null
    },
  } as unknown as KnowledgeRouteDeps)
  const url = `/api/v1/knowledge/pages/${randomUUID()}/versions/${randomUUID()}/contents`
  const response = await app.inject({ url })
  assert.equal(response.statusCode, 401, 'the content route remains registered behind authentication')
  assert.equal(response.json().error.code, 'AUTH_REQUIRED')
})

dbTest('drawer files exclude saved sources and deleting a source returns a useful conflict', async t => {
  const f = await emailReplyFixture(t)
  await f.prisma.project.update({ where: { id: f.project.id }, data: { teamId: f.team.id } })
  for (const action of ['read', 'edit'] as const) {
    await f.prisma.policyRule.create({ data: { organizationId: f.org.id, scope: 'organization', scopeId: f.org.id,
      resourceType: 'knowledge_page', action, effect: 'allow', createdBy: f.owner.id,
      bindings: { create: { actorType: 'user', actorId: f.owner.id } } } })
  }
  const space = await f.prisma.knowledgeSpace.create({ data: { organizationId: f.org.id,
    projectId: f.project.id, teamId: f.team.id, name: 'Research', createdBy: f.owner.id } })
  const source = await f.prisma.attachment.create({ data: { organizationId: f.org.id,
    filename: 'source.xlsx', kind: 'file', mime: 'application/octet-stream',
    storageKey: `source-delete-test/${randomUUID()}`, sizeBytes: 50n } })
  const page = await f.prisma.knowledgePage.create({ data: { organizationId: f.org.id,
    projectId: f.project.id, teamId: f.team.id, spaceId: space.id, title: source.filename,
    createdBy: f.owner.id, kind: 'file',
    versions: { create: { versionNumber: 1, authorType: 'user', authorId: f.owner.id,
      attachmentId: source.id } } } })
  await f.prisma.attachment.update({ where: { id: source.id }, data: { knowledgePageId: page.id } })
  const drawer = await f.prisma.attachment.create({ data: { organizationId: f.org.id,
    knowledgePageId: page.id, filename: 'notes.txt', kind: 'file', mime: 'text/plain',
    storageKey: `drawer-delete-test/${randomUUID()}`, sizeBytes: 3n } })
  const deletions: string[] = []
  const app = Fastify()
  t.after(() => app.close())
  registerKnowledgeBaseAttachmentRoutes(app, { prisma: f.prisma, requireActorContext: () => f.actor,
    fileService: { delete: async (id: string, _org: string, _attribution: unknown, _scope: unknown,
      options: { onlyUnreferenced: boolean }) => {
      assert.equal(options.onlyUnreferenced, true)
      if (id === source.id) throw new ReferencedAttachmentError()
      deletions.push(id)
      return true
    } } } as unknown as KnowledgeRouteDeps)
  const listing = await app.inject({ url: `/api/v1/knowledge/pages/${page.id}/attachments` })
  assert.equal(listing.statusCode, 200, listing.body)
  assert.deepEqual(listing.json().data.map((row: { id: string }) => row.id), [drawer.id])
  const sourceDownload = await app.inject({ url: `/api/v1/knowledge/attachments/${source.id}/download` })
  assert.equal(sourceDownload.statusCode, 404, 'saved sources use their version-authorized download')
  const protectedSource = await app.inject({ method: 'DELETE',
    url: `/api/v1/knowledge/attachments/${source.id}` })
  assert.equal(protectedSource.statusCode, 409, protectedSource.body)
  assert.equal(protectedSource.json().error.code, 'ATTACHMENT_IN_USE')
  assert.match(protectedSource.json().error.message, /Upload a new version/)
  const removed = await app.inject({ method: 'DELETE', url: `/api/v1/knowledge/attachments/${drawer.id}` })
  assert.equal(removed.statusCode, 204, removed.body)
  assert.deepEqual(deletions, [drawer.id])
})

dbTest('the uploads delete route returns a conflict for a version source owned by its uploader', async t => {
  const f = await emailReplyFixture(t)
  const space = await f.prisma.knowledgeSpace.create({ data: { organizationId: f.org.id,
    projectId: f.project.id, teamId: f.team.id, name: 'Source files', createdBy: f.owner.id } })
  const source = await f.prisma.attachment.create({ data: { organizationId: f.org.id, uploaderId: f.owner.id,
    filename: 'source.txt', kind: 'file', mime: 'text/plain',
    storageKey: `source-delete-test/${randomUUID()}`, sizeBytes: 12n } })
  await f.prisma.knowledgePage.create({ data: { organizationId: f.org.id,
    projectId: f.project.id, teamId: f.team.id, spaceId: space.id, title: source.filename,
    createdBy: f.owner.id, kind: 'file',
    versions: { create: { versionNumber: 1, authorType: 'user', authorId: f.owner.id,
      attachmentId: source.id } } } })
  const app = Fastify()
  t.after(() => app.close())
  const storage = { provider: 'filesystem' as const, localPath: '.tmp/uploads-version-source-guard' }
  const fileService = createFileService({ prisma: f.prisma, storage: getStorage(storage), maxUploadBytes: 100 })
  registerUploadRoutes(app, { prisma: f.prisma, requireActorContext: () => f.actor, fileService,
    config: { storage } } as unknown as Parameters<typeof registerUploadRoutes>[1])
  const refused = await app.inject({ method: 'DELETE', url: `/api/attachments/${source.id}` })
  assert.equal(refused.statusCode, 409, refused.body)
  assert.equal(refused.json().error.code, 'ATTACHMENT_IN_USE')
  assert.ok(await f.prisma.attachment.findUnique({ where: { id: source.id } }))
})

dbTest('an authorized agent rename notifies its existing Documents home without changing its audience', async t => {
  const f = await emailReplyFixture(t)
  const agent = await f.prisma.agent.create({ data: { organizationId: f.org.id, ownerUserId: f.owner.id,
    teamId: f.team.id, projectId: f.project.id, name: 'sales agent' } })
  const { spaceId } = await ensureAgentDocsSpace(f.prisma, { agentId: agent.id, agentName: agent.name,
    organizationId: f.org.id, projectId: f.project.id })
  const home = await f.prisma.knowledgeSpace.findUniqueOrThrow({ where: { id: spaceId } })
  const listener = new pg.Client({ connectionString: process.env.DATABASE_URL })
  await listener.connect()
  t.after(() => listener.end())
  await listener.query('LISTEN nessie_realtime')
  const notices: Array<{ scopes: unknown[]; message: { event: string; data: { kind: string; id: string } } }> = []
  listener.on('notification', notification => {
    try {
      const event = JSON.parse(notification.payload ?? '') as typeof notices[number]
      if (event.message?.event === 'directory.updated' && event.message.data.kind === 'knowledge-space'
        && event.message.data.id === spaceId) notices.push(event)
    } catch { /* A barrier token is not a directory message. */ }
  })
  const barrier = async () => {
    const token = randomUUID()
    const arrived = new Promise<void>(resolve => {
      const onNotice = (notice: pg.Notification) => {
        if (notice.payload !== token) return
        listener.off('notification', onNotice)
        resolve()
      }
      listener.on('notification', onNotice)
    })
    await listener.query('SELECT pg_notify($1,$2)', ['nessie_realtime', token])
    await arrived
  }
  const actor = { organizationId: f.org.id, userId: f.owner.id, teamId: f.team.id, sourceActor: f.actor }
  await updateAgentRecord(f.prisma, agent.id, actor, { organizationId: f.org.id, name: 'The Sales Guy' })
  await barrier()
  assert.equal(notices.length, 1)
  assert.deepEqual(notices[0].message.data, { kind: 'knowledge-space', id: spaceId })
  assert.deepEqual(notices[0].scopes, [{ kind: 'team', organizationId: f.org.id, teamId: f.team.id }])
  const renamed = await f.prisma.knowledgeSpace.findUniqueOrThrow({ where: { id: spaceId } })
  assert.deepEqual(renamed, { ...home, name: 'The Sales Guy — Documents', updatedAt: renamed.updatedAt })
  await updateAgentRecord(f.prisma, agent.id, actor, { organizationId: f.org.id, name: 'The Sales Guy' })
  await barrier()
  assert.equal(notices.length, 1, 'an unchanged name emits no duplicate home event')
})
