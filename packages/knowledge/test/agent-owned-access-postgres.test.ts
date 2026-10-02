import assert from 'node:assert/strict'
import test from 'node:test'

import { Prisma, type PrismaClient } from '@prisma/client'
import { visibleUserAlertWhere } from '@nessie/db'

import { canReadSpace, canWriteSpace, loadSpaceViewer } from '../src/access.js'
import { searchNativePagesHybrid } from '../src/native-search-hybrid.js'
import {
  readableSpaceIdsSql,
  readableSpaceIdsSqlForAgent,
} from '../src/native-search-access.js'
import { ensureAgentDocsSpace } from '../src/provisioning.js'
import { originalKnowledgeFixture } from './original-knowledge-fixture.js'

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

const sqlContainsSpace = async (
  prisma: PrismaClient,
  query: Prisma.Sql,
  spaceId: string,
): Promise<boolean> => {
  const rows = await prisma.$queryRaw<Array<{ id: string }>>(query)
  return rows.some((row) => row.id === spaceId)
}

runDatabaseTest('all four native reads agree for an original owner-only private home', async () => {
  const f = await originalKnowledgeFixture('agent-docs-native-access')
  const { organization, project, team, user: owner, otherUser: peer } = f
  const agent = await f.run(() => f.contentPrisma.agent.create({ data: {
    name: 'Private knowledge agent', organizationId: organization.id,
    ownerUserId: owner.id, parentAgentId: null, projectId: project.id,
    role: 'assistant', teamId: team.id, visibility: 'private',
  } }))
  const child = await f.run(() => f.contentPrisma.agent.create({ data: {
    name: 'Private knowledge child', organizationId: organization.id,
    ownerUserId: owner.id, parentAgentId: agent.id, projectId: project.id,
    role: 'researcher', teamId: team.id, visibility: 'private',
  } }))
  const unrelated = await f.run(() => f.contentPrisma.agent.create({ data: {
    name: 'Unrelated knowledge agent', organizationId: organization.id,
    projectId: project.id, role: 'assistant', teamId: team.id,
  } }))

  const home = await f.run(() => ensureAgentDocsSpace(f.contentPrisma, {
    agentId: agent.id, agentName: agent.name, organizationId: organization.id,
    projectId: project.id,
  }))
  const provider = f.provider()
  const page = await provider.createPage({
    authorId: agent.id,
    authorType: 'agent',
    body: 'Owner-only working notes contain the orbital checklist.',
    createdBy: owner.id,
    organizationId: organization.id,
    projectId: project.id,
    spaceId: home.spaceId,
    teamId: team.id,
    title: 'Working notes',
  })
  await provider.publishPage({ organizationId: organization.id, pageId: page.id })

  const [ownerViewer, childViewer, unrelatedViewer] = await f.run(async () => Promise.all([
    loadSpaceViewer(f.contentPrisma, organization.id, { actorId: owner.id, actorType: 'user' }),
    loadSpaceViewer(f.contentPrisma, organization.id, { actorId: child.id, actorType: 'agent' }),
    loadSpaceViewer(f.contentPrisma, organization.id, { actorId: unrelated.id, actorType: 'agent' }),
  ]))
  const peerViewer = await f.runPeer(() => loadSpaceViewer(f.contentPrisma, organization.id, {
    actorId: peer.id, actorType: 'user',
  }))
  const space = await provider.getSpace(organization.id, home.spaceId)
  assert.ok(space)
  assert.equal(space.ownerAgentId, agent.id)
  assert.equal(canReadSpace(space, ownerViewer), true)
  assert.equal(canWriteSpace(space, ownerViewer), true)
  assert.equal(canReadSpace(space, peerViewer), false)
  assert.equal(canReadSpace(space, childViewer), true)
  assert.equal(canWriteSpace(space, childViewer), true)
  assert.equal(canReadSpace(space, unrelatedViewer), false)

  const humanSearch = await f.run(() => searchNativePagesHybrid(f.contentPrisma, {
    organizationId: organization.id,
    query: 'orbital checklist',
    queryEmbedding: null,
    viewer: ownerViewer,
  }))
  assert.equal(humanSearch.data.some((hit) => hit.page.id === page.id), true)
  assert.equal(await f.run(() => sqlContainsSpace(
    f.contentPrisma, readableSpaceIdsSql(organization.id, ownerViewer), home.spaceId,
  )), true)
  assert.equal(await f.runPeer(() => sqlContainsSpace(
    f.contentPrisma, readableSpaceIdsSql(organization.id, peerViewer), home.spaceId,
  )), false)
  assert.ok(childViewer.agent)
  assert.equal(await f.run(() => sqlContainsSpace(
    f.contentPrisma, readableSpaceIdsSqlForAgent(organization.id, childViewer.agent!), home.spaceId,
  )), true)
  assert.ok(unrelatedViewer.agent)
  assert.equal(await f.run(() => sqlContainsSpace(
    f.contentPrisma, readableSpaceIdsSqlForAgent(organization.id, unrelatedViewer.agent!), home.spaceId,
  )), false)

  await f.run(() => f.contentPrisma.userAlert.createMany({ data: [owner, peer].map((person) => ({
    eventKey: `agent-doc-published:${page.id}:${person.id}`,
    kind: 'knowledge_published' as const,
    knowledgePageId: page.id,
    organizationId: organization.id,
    userId: person.id,
  })) }))
  const ownerAlerts = await f.run(() => f.contentPrisma.userAlert.findMany({
    where: visibleUserAlertWhere({ organizationId: organization.id, userId: owner.id }),
    select: { knowledgePageId: true },
  }))
  const peerAlerts = await f.runPeer(() => f.contentPrisma.userAlert.findMany({
    where: visibleUserAlertWhere({ organizationId: organization.id, userId: peer.id }),
    select: { knowledgePageId: true },
  }))
  assert.deepEqual(ownerAlerts, [{ knowledgePageId: page.id }])
  assert.deepEqual(peerAlerts, [])

  // Revocation removes original admission; no subsequent read impersonates the revoked person.
  await f.issuer.excludePersonFromTeam(f.session.claims.uoaIdentity!.subject, team.id)
  await assert.rejects(f.run(() => loadSpaceViewer(f.contentPrisma, organization.id, {
    actorId: owner.id, actorType: 'user',
  })), /team|membership|admission/i)
})
