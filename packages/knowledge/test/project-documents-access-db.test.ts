import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import type { LiveEntitlements } from '@nessie/runtime'
import { canReadSpace, canWriteSpace, loadSpaceViewer } from '../src/access.js'
import { createNativeKnowledgeProvider } from '../src/native-provider.js'
import { buildKnowledgeRoot } from '../src/native-root.js'
import { readableSpaceIdsSqlForViewer } from '../src/native-search-access.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('project folders listed for a live organisation manager are readable without joining', async (t) => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const organization = await prisma.organization.create({ data: { name: `project-docs-${suffix}` } })
  const user = await prisma.user.create({ data: { email: `project-docs-${suffix}@test.local` } })
  t.after(async () => {
    await prisma.organization.delete({ where: { id: organization.id } })
    await prisma.user.delete({ where: { id: user.id } })
    await prisma.$disconnect()
  })
  // The local role deliberately disagrees with the synthetic live UOA proof.
  await prisma.organizationMember.create({ data: {
    organizationId: organization.id, userId: user.id, role: 'member',
  } })
  const own = await prisma.project.create({ data: { organizationId: organization.id, name: 'Own project' } })
  const team = await prisma.team.create({ data: { name: 'Selected team', projectId: own.id } })
  const unjoined = await prisma.project.create({ data: {
    organizationId: organization.id, teamId: team.id, name: 'Unjoined project', visibility: 'protected',
  } })
  const elsewhere = await prisma.project.create({ data: {
    organizationId: organization.id, name: 'Other team', visibility: 'protected',
  } })
  await prisma.team.create({ data: { name: 'Other team', projectId: elsewhere.id } })
  await prisma.projectMember.create({ data: { projectId: own.id, userId: user.id } })
  const makeSpace = (projectId: string, visibility: 'private' | 'project', projectDocuments = false) =>
    prisma.knowledgeSpace.create({ data: {
      organizationId: organization.id, projectId, name: 'Documents', visibility,
      createdBy: randomUUID(), metadata: { projectDocuments },
    } })
  const docs = await makeSpace(unjoined.id, 'project', true)
  const privateDocs = await makeSpace(unjoined.id, 'private')
  const foreignDocs = await makeSpace(elsewhere.id, 'project')
  const provider = createNativeKnowledgeProvider(prisma)
  const records = await Promise.all([docs, privateDocs, foreignDocs].map(row =>
    provider.getSpace(organization.id, row.id)))
  const [documentSpace, privateSpace, foreignSpace] = records
  assert.ok(documentSpace && privateSpace && foreignSpace)
  const viewerFor = (proof: LiveEntitlements) => loadSpaceViewer(prisma, organization.id,
    { actorType: 'user', actorId: user.id }, { teamId: team.id, liveEntitlements: proof })
  const proofFor = (organizationRole: string): LiveEntitlements => ({
    kind: 'uoa', organizationId: organization.id, userId: user.id,
    organizationRole, teamIds: [team.id], teamRoles: { [team.id]: 'member' },
  })
  for (const role of ['owner', 'admin', 'member']) {
    const viewer = await viewerFor(proofFor(role))
    assert.equal(viewer.projectIds.has(unjoined.id), false, 'a read never joins a project')
    const allowed = role !== 'member'
    assert.equal(canReadSpace(documentSpace, viewer), allowed, role)
    assert.equal(canWriteSpace(documentSpace, viewer), false, 'management read is not a write grant')
    assert.equal(canReadSpace(privateSpace, viewer), false)
    assert.equal(canReadSpace(foreignSpace, viewer), false)
    const spaces = await provider.listSpaces({ organizationId: organization.id, viewer })
    assert.equal(spaces.data.some(space => space.id === docs.id), allowed, 'list and direct read agree')
    assert.equal(spaces.data.some(space => space.id === privateDocs.id || space.id === foreignDocs.id), false)
    const sql = readableSpaceIdsSqlForViewer(organization.id, viewer)
    assert.ok(sql)
    const search = await prisma.$queryRaw<{ id: string }[]>(sql)
    assert.equal(search.some(space => space.id === docs.id), allowed, 'search and direct read agree')
    assert.equal(search.some(space => space.id === privateDocs.id || space.id === foreignDocs.id), false)
    if (allowed) {
      const { root } = await buildKnowledgeRoot(prisma, {
        accessibleProjectIds: [own.id, unjoined.id], organizationId: organization.id,
        projectId: own.id, userId: user.id, viewer, provider, canManageAccess: () => false,
      })
      const row = root.projects.find(project => project.projectId === unjoined.id)
      assert.equal(row?.space.spaceId, docs.id)
      assert.equal(row?.space.canWrite, false)
      assert.equal(canReadSpace(documentSpace, viewer), true, 'the listed project must open')
    }
  }
  for (const proof of [{ kind: 'denied' } as const,
    { ...proofFor('owner'), userId: randomUUID() } as LiveEntitlements]) {
    const viewer = await viewerFor(proof)
    assert.equal(canReadSpace(documentSpace, viewer), false, 'revoked/mismatched authority stays closed')
    assert.equal((await provider.listSpaces({ organizationId: organization.id, viewer })).data.length, 0)
  }
  assert.equal(await prisma.projectMember.count({ where: { projectId: unjoined.id, userId: user.id } }), 0)
})
