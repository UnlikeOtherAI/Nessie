import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test, { type TestContext } from 'node:test'
import { PrismaClient } from '@prisma/client'
import { ensureKnowledgeFolder, createNativeKnowledgeProvider, type SpaceViewer } from '../src/index.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
const fixture = async (t: TestContext) => {
  const prisma = new PrismaClient()
  const org = await prisma.organization.create({ data: { name: `folder-${randomUUID()}` } })
  let successful = false
  t.after(async () => {
    try {
      if (successful) await prisma.organization.delete({ where: { id: org.id } })
      else t.diagnostic(`Retained folder fixture organization: ${org.id}`)
    } finally { await prisma.$disconnect() }
  })
  const project = await prisma.project.create({ data: { organizationId: org.id, name: 'Sales' } })
  const team = await prisma.team.create({ data: { projectId: project.id, name: 'Research' } })
  await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
  const agent = await prisma.agent.create({ data: { organizationId: org.id, projectId: project.id,
    teamId: team.id, name: 'Researcher' } })
  const otherAgent = await prisma.agent.create({ data: { organizationId: org.id, projectId: project.id,
    teamId: team.id, name: 'Another researcher' } })
  const space = await prisma.knowledgeSpace.create({ data: { organizationId: org.id, projectId: project.id,
    teamId: team.id, visibility: 'organization', name: 'Sales Docs', createdBy: agent.id } })
  const viewer: SpaceViewer = { team: { teamId: team.id, projectIds: new Set([project.id]),
    agentIds: new Set([agent.id, otherAgent.id]) }, baseEntitled: true, bypass: false,
    organizationRole: null, uoaMembershipVerified: false, userId: null, projectIds: new Set([project.id]),
    visibleAgentIds: new Set([agent.id]), agent: { id: agent.id, parentAgentId: null, orgBound: true,
      channelIds: new Set(), teamIds: new Set([team.id]), projectIds: new Set([project.id]), memberSpaceIds: new Set() } }
  const input = { organizationId: org.id, spaceId: space.id, title: 'Company research',
    createdBy: agent.id, viewer, principal: { actorType: 'agent' as const, actorId: agent.id } }
  const provider = createNativeKnowledgeProvider(prisma)
  const create = (title: string, extras = {}) => provider.createPage({ organizationId: org.id,
    projectId: project.id, spaceId: space.id, title, kind: 'folder', authorType: 'agent',
    authorId: agent.id, createdBy: agent.id, ...extras })
  return { prisma, org, agent, otherAgent, space, input, create, markSuccessful: () => { successful = true } }
}

dbTest('concurrent folder retries reuse one canonical published node without a version', async t => {
  const f = await fixture(t)
  const parent = await f.create('Company research')
  const input = { ...f.input, parentPageId: parent.id, title: 'Wellness — CZ_1079439' }
  const results = await Promise.all(Array.from({ length: 4 }, () => ensureKnowledgeFolder(f.prisma, input)))
  assert.equal(new Set(results.map(result => result.page.id)).size, 1)
  assert.equal(results.filter(result => !result.reused).length, 1)
  const page = results[0]!.page
  assert.equal(page.kind, 'folder')
  assert.equal(page.status, 'published')
  assert.equal(page.parentPageId, parent.id)
  assert.equal(page.teamId, f.space.teamId)
  assert.equal(page.latestVersion, null)
  assert.equal(await f.prisma.knowledgePageVersion.count({ where: { pageId: page.id } }), 0)
  assert.equal(await f.prisma.knowledgePage.count({ where: { spaceId: f.space.id,
    title: input.title, parentPageId: parent.id, deletedAt: null } }), 1)
  f.markSuccessful()
})

dbTest('folder reuse never bypasses team, restricted space, or private parent access', async t => {
  const f = await fixture(t)
  const existing = await f.create('Company research')
  await assert.rejects(ensureKnowledgeFolder(f.prisma, { ...f.input, viewer: {
    ...f.input.viewer, team: { teamId: randomUUID(), projectIds: new Set(), agentIds: new Set() },
  } }), /not accessible/)
  await f.prisma.knowledgeSpace.update({ where: { id: f.space.id }, data: { sensitivityTier: 'restricted' } })
  await assert.rejects(ensureKnowledgeFolder(f.prisma, f.input), /not accessible/)
  await f.prisma.knowledgeSpace.update({ where: { id: f.space.id }, data: { sensitivityTier: 'normal' } })
  const privateParent = await f.create('Another agent private folder', { privateToAgentId: f.otherAgent.id })
  await assert.rejects(ensureKnowledgeFolder(f.prisma, { ...f.input, parentPageId: privateParent.id }), /not accessible/)
  await f.prisma.knowledgePage.update({ where: { id: existing.id }, data: { privateToAgentId: f.otherAgent.id } })
  await assert.rejects(ensureKnowledgeFolder(f.prisma, f.input), /not accessible/)
  await f.prisma.knowledgePage.update({ where: { id: existing.id }, data: {
    privateToAgentId: null, sensitivityTier: 'restricted',
  } })
  await assert.rejects(ensureKnowledgeFolder(f.prisma, f.input), /not accessible/)
  f.markSuccessful()
})

dbTest('folder creation refuses ambiguous siblings, file collisions and invalid parent paths', async t => {
  const f = await fixture(t)
  await f.create('Company research')
  await f.create('Company research')
  await assert.rejects(ensureKnowledgeFolder(f.prisma, f.input), /conflicting live items/)
  const file = await f.create('File collision', { kind: 'file' })
  await assert.rejects(ensureKnowledgeFolder(f.prisma, { ...f.input, title: file.title }), /conflicting live items/)
  await assert.rejects(ensureKnowledgeFolder(f.prisma, { ...f.input, parentPageId: file.id }), /not accessible/)
  for (const title of ['../Company', 'Company/Research', 'Company\\Research', '.', '..', 'bad\nname']) {
    await assert.rejects(ensureKnowledgeFolder(f.prisma, { ...f.input, title }), /one folder name/)
  }
  const parent = await f.create('Archived parent')
  await f.prisma.knowledgePage.update({ where: { id: parent.id }, data: { status: 'archived' } })
  await assert.rejects(ensureKnowledgeFolder(f.prisma, { ...f.input, parentPageId: parent.id }), /read-only/)
  const deletedParent = await f.create('Deleted parent')
  await f.prisma.knowledgePage.update({ where: { id: deletedParent.id }, data: { deletedAt: new Date() } })
  await assert.rejects(ensureKnowledgeFolder(f.prisma, { ...f.input, parentPageId: deletedParent.id }), /not accessible/)
  f.markSuccessful()
})
