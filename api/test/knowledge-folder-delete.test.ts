import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import Fastify from 'fastify'
import { PrismaClient } from '@prisma/client'
import { createNativeKnowledgeProvider, ensureMyDocsSpace, purgeArchiveFileCleanups } from '@nessie/knowledge'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { registerKnowledgeBaseRoutes } from '../src/routes/knowledge-base.js'
import { seedDefaultPolicies } from '../src/services/policy-seed.js'

/**
 * The Finder's folder doorways, against the routes they call: "New folder
 * inside" is `POST /spaces/:id/pages` with the folder as `parentPageId`, and
 * Delete is `DELETE /pages/:id`. Delete promises "Everything inside it will
 * be deleted too. Uploaded files are removed from storage straight away", so
 * the route must archive and purge the whole subtree, not the folder row.
 */
const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('a folder made inside a folder, deleted, takes its contents and their files with it', async (t) => {
  const prisma = new PrismaClient()
  const organizationId = randomUUID()
  const ownerId = randomUUID()
  t.after(async () => {
    await prisma.organization.deleteMany({ where: { id: organizationId } })
    await prisma.user.deleteMany({ where: { id: ownerId } })
    await prisma.$disconnect()
  })
  await prisma.organization.create({ data: { id: organizationId, name: `kb-folder-delete-${organizationId}` } })
  await prisma.user.create({ data: { id: ownerId, email: `${ownerId}@kb-folder-delete.test`, displayName: 'Owner' } })
  await prisma.organizationMember.create({ data: { organizationId, userId: ownerId, role: 'owner' } })
  const project = await prisma.project.create({ data: { organizationId, name: 'Folders' } })
  const team = await prisma.team.create({ data: { name: 'Folders', projectId: project.id } })
  await prisma.projectMember.create({ data: { projectId: project.id, userId: ownerId, role: 'member' } })
  await seedDefaultPolicies(prisma, organizationId, ownerId)
  const personal = await ensureMyDocsSpace(prisma, {
    organizationId, projectId: project.id, teamId: team.id, userId: ownerId,
  })

  const purged: string[] = []
  const actor = {
    actionContext: { requestId: 'kb-folder-delete' },
    actor: { actorId: ownerId, actorType: 'user', roles: ['owner'] },
    tenant: { organizationId, projectId: project.id, teamId: team.id },
  } as AuthorizedActionContext
  const app = Fastify({ logger: false })
  const provider = createNativeKnowledgeProvider(prisma)
  let beforeArchive = async () => {}
  let failPage = ''
  const fileService = { purgeKnowledgePageFiles: async (pageId: string) => {
    if (pageId === failPage) throw new Error('temporary storage outage')
    purged.push(pageId)
  } }
  registerKnowledgeBaseRoutes(app, {
    prisma,
    knowledgeProvider: { ...provider, archivePage: async (...args: Parameters<typeof provider.archivePage>) => {
      await beforeArchive()
      return provider.archivePage(...args)
    } },
    fileService,
    requireActorContext: () => actor,
  } as unknown as Parameters<typeof registerKnowledgeBaseRoutes>[1])
  t.after(() => app.close())

  const create = async (payload: Record<string, unknown>) => {
    const response = await app.inject({
      method: 'POST', url: `/api/knowledge-base/spaces/${personal.spaceId}/pages`, payload,
    })
    assert.equal(response.statusCode, 201, response.body)
    return (response.json() as { data: { id: string; parentPageId: string | null } }).data
  }

  const outer = await create({ kind: 'folder', title: 'Contracts' })
  const inner = await create({ kind: 'folder', title: 'Leases', parentPageId: outer.id })
  assert.equal(inner.parentPageId, outer.id, 'New folder inside lands inside')
  const lease = await create({ title: 'Lease', body: '<p>Terms</p>', parentPageId: inner.id })
  const beside = await create({ title: 'Beside', body: '<p>Stays</p>' })

  const moved = await create({ title: 'Removed from the folder before delete', parentPageId: inner.id })
  beforeArchive = async () => { await provider.movePage({ organizationId, pageId: moved.id, parentPageId: null }) }
  failPage = lease.id
  const removed = await app.inject({ method: 'DELETE', url: `/api/knowledge-base/pages/${outer.id}` })
  assert.equal(removed.statusCode, 200, removed.body)

  assert.deepEqual(new Set(purged), new Set([outer.id, inner.id]))
  const intent = await prisma.operationReceipt.findFirstOrThrow({
    where: { scopeKind: 'knowledge_archive_file_cleanup', scopeId: lease.id },
  })
  assert.equal((intent.payload as { actorId: string }).actorId, ownerId)
  failPage = ''
  await purgeArchiveFileCleanups(prisma, fileService, {
    folderSync: false, operationId: intent.operationId, now: new Date(intent.dueAt.getTime() + 1),
  })
  assert.deepEqual(new Set(purged), new Set([outer.id, inner.id, lease.id]))
  assert.ok(!purged.includes(moved.id))
  const listed = await app.inject({ method: 'GET', url: `/api/knowledge-base/spaces/${personal.spaceId}/pages` })
  assert.equal(listed.statusCode, 200, listed.body)
  const ids = (listed.json() as { data: { id: string }[] }).data.map((page) => page.id)
  assert.ok(ids.includes(beside.id))
  for (const id of [outer.id, inner.id, lease.id]) assert.ok(!ids.includes(id), `${id} is gone from the tree`)
  const statuses = await prisma.knowledgePage.findMany({
    where: { id: { in: [outer.id, inner.id, lease.id, beside.id] } }, select: { id: true, status: true },
  })
  for (const row of statuses) {
    assert.equal(row.status === 'archived', row.id !== beside.id, `${row.id} archived with its folder only`)
  }
})
