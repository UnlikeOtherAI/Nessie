import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { createNativeKnowledgeProvider, type SpaceViewer } from '@nessie/knowledge'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { createDirectoryMeasurement } from '../../packages/knowledge/test/support/directory-measurement.js'
import { listSharedRootSubtree } from '../src/services/knowledge-shared-subtree.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('shared document-root summaries use only root facts and complete body-free history authority', async t => {
  const meter = createDirectoryMeasurement()
  const { prisma } = meter
  const organizationId = randomUUID()
  const fixtureUsers = ['owner', 'reader'].map(displayName => ({ id: randomUUID(), displayName }))
  t.after(async () => {
    try {
      await prisma.$transaction(async tx => {
        await tx.project.updateMany({ where: { organizationId }, data: { teamId: null } })
        await tx.organization.deleteMany({ where: { id: organizationId } })
        await tx.user.deleteMany({ where: { id: { in: fixtureUsers.map(user => user.id) } } })
      })
    } finally { await meter.disconnect() }
  })
  const organization = await prisma.organization.create({ data: {
    id: organizationId, name: `shared-summary-${randomUUID()}` } })
  const users = await Promise.all(fixtureUsers.map(user => prisma.user.create({ data: {
    ...user, email: `${randomUUID()}@example.test`,
  } })))
  const [owner, reader] = users
  assert.ok(owner && reader)
  const project = await prisma.project.create({ data: { organizationId: organization.id, name: 'Shared project' } })
  const team = await prisma.team.create({ data: { projectId: project.id, name: 'Selected team' } })
  await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
  const space = await prisma.knowledgeSpace.create({ data: { organizationId: organization.id,
    projectId: project.id, teamId: team.id, name: 'Private home', createdBy: owner.id, visibility: 'private' } })
  const root = await prisma.knowledgePage.create({ data: { organizationId: organization.id,
    projectId: project.id, teamId: team.id, spaceId: space.id, title: 'Shared document', createdBy: owner.id,
    versions: { create: { versionNumber: 1, body: '<p>Large shared body</p>'.repeat(500),
      authorType: 'user', authorId: owner.id } },
  } })
  await prisma.knowledgePageShare.create({ data: { organizationId: organization.id, pageId: root.id,
    spaceId: space.id, granteeUserId: reader.id, grantedByUserId: owner.id, access: 'view' } })
  const actorContext: AuthorizedActionContext = { actor: { actorType: 'user', actorId: reader.id },
    tenant: { organizationId: organization.id, projectId: project.id, teamId: team.id },
    actionContext: { requestId: randomUUID() } }
  const viewer: SpaceViewer = { baseEntitled: true, bypass: false, organizationRole: 'member',
    uoaMembershipVerified: false, userId: reader.id, projectIds: new Set(), visibleAgentIds: new Set(),
    team: { teamId: team.id, projectIds: new Set([project.id]), agentIds: new Set() },
    disclosureViewer: { kind: 'user', userId: reader.id, teamId: team.id, scopes: [] } }
  const provider = { ...createNativeKnowledgeProvider(prisma),
    getPage: async () => { throw new Error('Shared summary must not hydrate a full root page') } }
  const read = () => listSharedRootSubtree(prisma, provider, { actorContext, viewer,
    spaceId: space.id, rootPageId: root.id, summaries: true })
  const ordinary = await meter.measure(read)
  assert.deepEqual(ordinary.value?.pages.map(page => page.id), [root.id])
  assert.deepEqual(ordinary.measurement.bodyReads, [], 'even a document root must not hydrate version bodies')
  assert.equal(ordinary.value?.pages[0]?.latestVersion?.body, null)
  const foreignSource = randomUUID()
  const previous = await prisma.knowledgePageVersion.findFirstOrThrow({ where: { pageId: root.id } })
  await prisma.knowledgePageVersionBasisScope.create({ data: { organizationId: organization.id,
    versionId: previous.id, scopeType: 'channel', scopeId: foreignSource } })
  await prisma.knowledgePageVersion.create({ data: { pageId: root.id, versionNumber: 2,
    body: '<p>Public latest cannot release older history</p>', authorType: 'user', authorId: owner.id } })
  const deniedHistory = await meter.measure(read)
  assert.deepEqual(deniedHistory.value?.pages, [], 'a page share never grants its historical source room')
  assert.deepEqual(deniedHistory.measurement.bodyReads, [])
  await prisma.knowledgePageShare.deleteMany({ where: { pageId: root.id, granteeUserId: reader.id } })
  assert.equal(await read(), null, 'revocation removes the subtree doorway immediately')
  t.diagnostic(JSON.stringify({ proof: 'real-postgres-shared-summary-service', n: 1,
    ordinaryQueries: ordinary.measurement.queries.length,
    refusedHistoryQueries: deniedHistory.measurement.queries.length,
    selectedBodyRows: 0, selectedBodyBytes: 0,
    limitations: 'Prepared local viewer seam; no signed HTTP or live UOA admission claim.' }))
})
