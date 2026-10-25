import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test, { type TestContext } from 'node:test'
import { PrismaClient, type Prisma } from '@prisma/client'
import { ensureKnowledgeFolder, createNativeKnowledgeProvider, applyTransferMove,
  lockKnowledgeSpaceTrees, loadTransferSpaceScope, loadKnowledgeFolderAudience, type SpaceViewer } from '../src/index.js'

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
      channelIds: new Set(), teamIds: new Set([team.id]),
      projectIds: new Set([project.id]), memberSpaceIds: new Set() } }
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
  const rootResults = await Promise.all(Array.from({ length: 4 }, () => ensureKnowledgeFolder(f.prisma, {
    ...f.input, title: 'Concurrent root folder',
  })))
  assert.equal(new Set(rootResults.map(result => result.page.id)).size, 1)
  assert.equal(rootResults.filter(result => !result.reused).length, 1)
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
  await assert.rejects(ensureKnowledgeFolder(f.prisma, {
    ...f.input, parentPageId: privateParent.id,
  }), /not accessible/)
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
  await assert.rejects(ensureKnowledgeFolder(f.prisma, {
    ...f.input, parentPageId: deletedParent.id,
  }), /not accessible/)
  f.markSuccessful()
})

dbTest('folder admission refuses a tree-first transfer conflict without waiting while holding its parent row', async t => {
  const f = await fixture(t)
  const parent = await f.create('Company research')
  const destination = await f.prisma.knowledgeSpace.create({ data: { organizationId: f.org.id,
    projectId: f.space.projectId, teamId: f.space.teamId, name: 'Moved research',
    visibility: 'organization', createdBy: f.agent.id } })
  let treeHeld!: () => void, parentHeld!: () => void, updateAttempted!: () => void
  const treeReady = new Promise<void>(resolve => { treeHeld = resolve })
  const parentReady = new Promise<void>(resolve => { parentHeld = resolve })
  const transferReady = new Promise<void>(resolve => { updateAttempted = resolve })
  const transfer = f.prisma.$transaction(async tx => {
    await lockKnowledgeSpaceTrees(tx, [f.space.id, destination.id])
    treeHeld()
    await parentReady
    const scope = await loadTransferSpaceScope(tx, f.org.id, destination.id)
    assert.ok(scope)
    const observed = new Proxy(tx, { get(client, key) {
      if (key !== '$executeRaw') return Reflect.get(client, key)
      return (...args: Parameters<typeof client.$executeRaw>) => {
        if ((args[0] as Prisma.Sql).sql?.includes('UPDATE knowledge_pages')) updateAttempted()
        return client.$executeRaw(...args)
      }
    } })
    return applyTransferMove(observed, { organizationId: f.org.id, pageIds: [parent.id], rootIds: [parent.id],
      targetSpace: scope, parentPageId: null, startPosition: 0 })
  }, { timeout: 15_000 })
  await treeReady
  const observed = new Proxy(f.prisma, { get(client, key) {
    if (key !== '$transaction') return Reflect.get(client, key)
    return (work: (tx: Prisma.TransactionClient) => Promise<unknown>) => client.$transaction(tx => work(
      new Proxy(tx, { get(transaction, operation) {
        if (operation !== '$queryRaw') return Reflect.get(transaction, operation)
        return async (...args: Parameters<typeof transaction.$queryRaw>) => {
          const value = await transaction.$queryRaw(...args)
          if ((args[0] as Prisma.Sql).sql?.includes('FOR NO KEY UPDATE')) {
            parentHeld()
            await transferReady
          }
          return value
        }
      } })), { timeout: 15_000 })
  } })
  await assert.rejects(ensureKnowledgeFolder(observed, {
    ...f.input, parentPageId: parent.id, title: 'Company — source-123',
  }), /folders are changing/)
  assert.equal((await transfer).pagesMoved, 1)
  assert.equal(await f.prisma.knowledgePage.count({ where: { parentPageId: parent.id } }), 0)
  const retry = await ensureKnowledgeFolder(f.prisma, {
    ...f.input, spaceId: destination.id, parentPageId: parent.id, title: 'Company — source-123',
  })
  assert.equal(retry.page.spaceId, destination.id)
  assert.equal(retry.reused, false)
  f.markSuccessful()
})

dbTest('a changed folder audience invalidates a prepared publication check before any mutation', async t => {
  const f = await fixture(t)
  const before = await createNativeKnowledgeProvider(f.prisma).getSpace(f.org.id, f.space.id)
  assert.ok(before)
  const audience = await loadKnowledgeFolderAudience(f.prisma, before)
  await f.prisma.knowledgeSpace.update({ where: { id: f.space.id }, data: { visibility: 'project' } })
  await assert.rejects(ensureKnowledgeFolder(f.prisma, {
    ...f.input, expectedAudience: audience.key,
  }), /access changed/)
  assert.equal(await f.prisma.knowledgePage.count({ where: { spaceId: f.space.id } }), 0)
  f.markSuccessful()
})
