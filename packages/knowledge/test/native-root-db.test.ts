import assert from 'node:assert/strict'
import test from 'node:test'

import { loadSpaceViewer } from '../src/access.js'
import { buildKnowledgeRoot } from '../src/native-root.js'
import { originalKnowledgeFixture } from './original-knowledge-fixture.js'

/**
 * The root column's project rows (data-and-api.md §7). Two things broke
 * together: the root listed `viewer.projectIds` (memberships only) while
 * `GET /api/projects` lists every live project for an organisation
 * owner/admin, so an owner's own project had no folder; and a project's
 * Documents space waited for a first open, so the row that did appear could
 * be a `project-unopened` placeholder. The root now takes the caller's
 * accessible-project read and provisions every listed project's folder
 * itself.
 *
 * A DB test because every part of the contract is a row: the space that must
 * exist after the read, exactly once, and the channel-root/deleted projects
 * that must not become rows at all.
 */
const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('the root provisions every accessible project’s folder and mirrors live project filters', async () => {
  const f = await originalKnowledgeFixture('kb-root-build')
  const { prisma, organization, project: apollo, user } = f
  const sales = await prisma.project.create({ data: {
    name: 'Sales root test', organizationId: organization.id, teamId: f.team.id,
  } })
  const anchor = await prisma.project.findFirstOrThrow({
    where: { organizationId: organization.id, teamId: f.team.id, channelRoot: true },
  })
  const deleted = await prisma.project.create({ data: {
    deletedAt: new Date(), name: 'Gone root test', organizationId: organization.id, teamId: f.team.id,
  } })
  const provider = f.provider()
  const build = async (accessibleProjectIds: string[] | 'all') => f.run(async () => buildKnowledgeRoot(f.contentPrisma, {
    accessibleProjectIds,
    canManageAccess: () => false,
    organizationId: organization.id,
    projectId: apollo.id,
    provider,
    userId: user.id,
    viewer: await loadSpaceViewer(f.contentPrisma, organization.id, { actorId: user.id, actorType: 'user' }),
  }))

  // A member's read: their one project, with its folder provisioned by the
  // read itself rather than by a first click on a placeholder row.
  const first = await build([apollo.id])
  assert.equal(first.root.projects.length, 1)
  assert.equal(first.root.projects[0]?.projectId, apollo.id)
  const apolloSpaceId = first.root.projects[0]?.space.spaceId
  assert.ok(apolloSpaceId)
  assert.equal(first.root.projects[0]?.space.name, 'Project Documents')
  // The project's Documents folder is never also a shared folder.
  assert.equal(first.root.shared.some((space) => space.spaceId === apolloSpaceId), false)

  // A repeat read is idempotent: the same space, and still exactly one.
  const again = await build([apollo.id])
  assert.equal(again.root.projects[0]?.space.spaceId, apolloSpaceId)
  const apolloSpaces = await prisma.knowledgeSpace.count({
    where: {
      deletedAt: null,
      metadata: { path: ['projectDocuments'], equals: true },
      organizationId: organization.id,
      projectId: apollo.id,
    },
  })
  assert.equal(apolloSpaces, 1, 'the advisory-locked ensure must not double-create')

  // An organisation owner/admin's read ('all'): Sales has a folder even
  // though the viewer holds no membership in it — the two surfaces agree.
  // The channel-root anchor and the deleted project stay out, mirroring
  // listProjectsForUser's filters.
  const owners = await build('all')
  assert.deepEqual(
    owners.root.projects.map((project) => project.projectId).sort(),
    [apollo.id, sales.id].sort(),
  )
  const salesRow = owners.root.projects.find((project) => project.projectId === sales.id)
  assert.ok(salesRow?.space.spaceId, 'an owner’s non-member project still has its folder')
  assert.equal(owners.root.projects.some((project) => project.projectId === anchor.id), false)
  assert.equal(owners.root.projects.some((project) => project.projectId === deleted.id), false)
})
