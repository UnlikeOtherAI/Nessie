import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import { ReferencedAttachmentError } from '@nessie/runtime'
import { emailReplyFixture } from '../../packages/team-admin/test/email-trigger-reply-fixture.js'
import { registerKnowledgeBaseAttachmentRoutes } from '../src/routes/knowledge-base-attachments.js'
import type { KnowledgeRouteDeps } from '../src/routes/knowledge-base-access.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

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
  const listing = await app.inject({ url: `/api/knowledge-base/pages/${page.id}/attachments` })
  assert.equal(listing.statusCode, 200, listing.body)
  assert.deepEqual(listing.json().data.map((row: { id: string }) => row.id), [drawer.id])
  const sourceDownload = await app.inject({ url: `/api/knowledge-base/attachments/${source.id}/download` })
  assert.equal(sourceDownload.statusCode, 404, 'saved sources use their version-authorized download')
  const protectedSource = await app.inject({ method: 'DELETE',
    url: `/api/knowledge-base/attachments/${source.id}` })
  assert.equal(protectedSource.statusCode, 409, protectedSource.body)
  assert.equal(protectedSource.json().error.code, 'ATTACHMENT_IN_USE')
  assert.match(protectedSource.json().error.message, /Upload a new version/)
  const removed = await app.inject({ method: 'DELETE', url: `/api/knowledge-base/attachments/${drawer.id}` })
  assert.equal(removed.statusCode, 204, removed.body)
  assert.deepEqual(deletions, [drawer.id])
})
