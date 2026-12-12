import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'

import { archivablePageIds, createNativeKnowledgeProvider } from '../src/native-provider.js'

/**
 * Deleting a folder.
 *
 * The Finder's Delete says "Everything inside it will be deleted too", but
 * `archivePage` archived the one row it was given. A deleted folder's
 * documents stayed `published` under a parent nobody could open: gone from
 * the tree, still in search, Latest and the agents' tools, and still holding
 * storage. A DB test, because the defect is rows that should have moved.
 */
const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('deleting a folder archives everything inside it, and nothing beside it', async (t) => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const email = `kb-folder-archive-${suffix}@test.local`
  let organizationId: string | null = null
  t.after(async () => {
    if (organizationId) await prisma.organization.deleteMany({ where: { id: organizationId } })
    await prisma.user.deleteMany({ where: { email } })
    await prisma.$disconnect()
  })

  const organization = await prisma.organization.create({ data: { name: `kb-folder-archive-${suffix}` } })
  organizationId = organization.id
  const user = await prisma.user.create({ data: { displayName: 'Folder owner', email } })
  await prisma.organizationMember.create({ data: { organizationId: organization.id, userId: user.id } })
  const project = await prisma.project.create({
    data: { name: `kb-folder-archive-project-${suffix}`, organizationId: organization.id },
  })
  const space = await prisma.knowledgeSpace.create({
    data: {
      createdBy: user.id, name: `kb-folder-archive-space-${suffix}`,
      organizationId: organization.id, projectId: project.id, visibility: 'project',
    },
  })

  const provider = createNativeKnowledgeProvider(prisma)
  const create = (title: string, kind: 'folder' | 'document', parentPageId: string | null = null) =>
    provider.createPage({
      authorId: user.id, authorType: 'user', createdBy: user.id, kind, organizationId: organization.id,
      parentPageId, projectId: project.id, spaceId: space.id, title,
      ...(kind === 'document' ? { body: '<p>Terms</p>' } : {}),
    })

  const contracts = await create('Contracts', 'folder')
  const leases = await create('Leases', 'folder', contracts.id)
  const lease = await create('Lease', 'document', leases.id)
  const invoice = await create('Invoice', 'document', contracts.id)
  const sibling = await create('Sibling', 'document')

  assert.deepEqual(
    new Set(await archivablePageIds(prisma, organization.id, contracts.id)),
    new Set([contracts.id, leases.id, lease.id, invoice.id]),
  )

  await provider.archivePage(organization.id, contracts.id)

  const statusOf = async (id: string) =>
    (await prisma.knowledgePage.findUniqueOrThrow({ where: { id }, select: { status: true } })).status
  for (const page of [contracts, leases, lease, invoice]) {
    assert.equal(await statusOf(page.id), 'archived', `${page.title} goes with its folder`)
  }
  assert.notEqual(await statusOf(sibling.id), 'archived', 'a page beside the folder stays')
  assert.deepEqual(
    (await provider.listPages({ organizationId: organization.id, spaceId: space.id })).map((page) => page.id),
    [sibling.id],
  )
})
