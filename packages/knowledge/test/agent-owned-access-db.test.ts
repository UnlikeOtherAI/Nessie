import assert from 'node:assert/strict'
import test from 'node:test'

import { Prisma, type PrismaClient } from '@prisma/client'
import { visibleUserAlertWhere } from '@nessie/db'

import { canReadSpace, canWriteSpace, loadSpaceViewer } from '../src/access.js'
import { mapSpace, spaceInclude } from '../src/native-mappers.js'
import {
  readableSpaceIdsSql,
  readableSpaceIdsSqlForAgent,
} from '../src/native-search-access.js'
import { originalKnowledgeFixture } from './original-knowledge-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

const queryReadableSpaceIds = (
  prisma: PrismaClient,
  query: Prisma.Sql,
): Promise<Array<{ id: string }>> => prisma.$queryRaw(query)

dbTest('four agent-document reads agree on a valid private home and reject a foreign room binding', async () => {
  const f = await originalKnowledgeFixture('agent-doc-access')
  const { prisma, organization, project, team, user: visibleUser, otherUser: hiddenUser } = f
  const agent = await f.run(() => prisma.agent.create({ data: {
    name: 'Private agent documents', organizationId: organization.id,
    ownerUserId: visibleUser.id, projectId: project.id, teamId: team.id,
    role: 'researcher', visibility: 'private',
  } }))
  const channel = await f.run(() => prisma.channel.create({ data: {
    label: 'Shared reader room', organizationId: organization.id, projectId: project.id,
    slug: `agent-doc-private-${agent.id}`, teamId: team.id, visibility: 'private',
    members: { create: { userId: hiddenUser.id } },
  } }))
  // Private agents cannot be actively bound to another person's room. Keep
  // the leak regression at the structural ingress boundary rather than
  // seeding a historical state the live serving role is forbidden to create.
  await assert.rejects(f.run(() => prisma.agentBinding.create({
    data: { agentId: agent.id, channelId: channel.id },
  })), (error: unknown) => {
    assert.equal((error as { code?: string }).code, 'P2004')
    return true
  }, 'a private agent cannot be bound to another person’s room')
  assert.equal(await prisma.agentBinding.count({ where: { agentId: agent.id } }), 0)
  const space = await prisma.knowledgeSpace.create({
    data: {
      createdBy: visibleUser.id,
      name: `${agent.name} — Documents`,
      organizationId: organization.id,
      ownerAgentId: agent.id,
      projectId: project.id,
      teamId: team.id,
      visibility: 'private',
    },
    include: spaceInclude,
  })
  const page = await prisma.knowledgePage.create({
    data: {
      createdBy: visibleUser.id,
      organizationId: organization.id,
      projectId: project.id,
      teamId: team.id,
      spaceId: space.id,
      status: 'published',
      title: 'Agent field notes',
      visibility: 'private',
    },
  })
  await prisma.userAlert.createMany({
    data: [visibleUser, hiddenUser].map((alertUser) => ({
      eventKey: `agent-doc-published:${agent.id}:${alertUser.id}`,
      kind: 'knowledge_published' as const,
      knowledgePageId: page.id,
      organizationId: organization.id,
      userId: alertUser.id,
    })),
  })

  const [visibleViewer, agentViewer] = await f.run(async () => Promise.all([
    loadSpaceViewer(f.contentPrisma, organization.id, {
      actorId: visibleUser.id,
      actorType: 'user',
    }),
    loadSpaceViewer(f.contentPrisma, organization.id, {
      actorId: agent.id,
      actorType: 'agent',
    }, { effectiveUserId: visibleUser.id }),
  ]))
  const hiddenViewer = await f.runPeer(() => loadSpaceViewer(f.contentPrisma, organization.id, {
    actorId: hiddenUser.id, actorType: 'user',
  }))
  const mappedSpace = mapSpace(space)

  assert.equal(canReadSpace(mappedSpace, visibleViewer), true)
  assert.equal(
    canReadSpace(mappedSpace, hiddenViewer),
    false,
    'a peer who shares the attempted room still cannot read the private home',
  )
  assert.equal(canReadSpace(mappedSpace, agentViewer), true)
  assert.equal(canWriteSpace(mappedSpace, agentViewer), true)

  const [visibleSql, hiddenSql, agentSql] = await Promise.all([
    f.run(() => queryReadableSpaceIds(
      prisma,
      readableSpaceIdsSql(organization.id, visibleViewer),
    )),
    f.runPeer(() => queryReadableSpaceIds(
      f.contentPrisma,
      readableSpaceIdsSql(organization.id, hiddenViewer),
    )),
    f.run(() => queryReadableSpaceIds(
      prisma,
      readableSpaceIdsSqlForAgent(organization.id, agentViewer.agent!),
    )),
  ])
  assert.equal(visibleSql.some((row) => row.id === space.id), true)
  assert.equal(
    hiddenSql.some((row) => row.id === space.id),
    false,
    'the SQL search mirror must apply the same private-agent fence',
  )
  assert.equal(agentSql.some((row) => row.id === space.id), true)

  const [visibleAlerts, hiddenAlerts] = await Promise.all([
    f.run(() => f.contentPrisma.userAlert.findMany({
      where: visibleUserAlertWhere({
        organizationId: organization.id,
        userId: visibleUser.id,
      }),
    })),
    f.runPeer(() => f.contentPrisma.userAlert.findMany({
      where: visibleUserAlertWhere({
        organizationId: organization.id,
        userId: hiddenUser.id,
      }),
    })),
  ])
  assert.equal(visibleAlerts.some((alert) => alert.knowledgePageId === page.id), true)
  assert.equal(hiddenAlerts.some((alert) => alert.knowledgePageId === page.id), false)
})

dbTest('a revoked steward loses read access to an unbound agent home', async () => {
  const f = await originalKnowledgeFixture('agent-doc-steward')
  const { prisma, organization, project, user } = f
  const agent = await prisma.agent.create({
    data: {
      name: 'Stewarded agent',
      organizationId: organization.id,
      ownerUserId: user.id,
      teamId: f.team.id,
      projectId: project.id,
      role: 'assistant',
    },
  })
  const space = await prisma.knowledgeSpace.create({
    data: {
      createdBy: user.id,
      name: `${agent.name} — Documents`,
      organizationId: organization.id,
      ownerAgentId: agent.id,
      projectId: project.id,
      teamId: f.team.id,
      visibility: 'private',
    },
    include: spaceInclude,
  })
  const mappedSpace = mapSpace(space)

  const before = await f.run(() => loadSpaceViewer(f.contentPrisma, organization.id, {
    actorId: user.id,
    actorType: 'user',
  }))
  assert.equal(canReadSpace(mappedSpace, before), true)

  await f.issuer.excludePersonFromTeam(f.session.claims.uoaIdentity!.subject,
    f.session.claims.uoaIdentity!.teamId)
  await assert.rejects(f.run(() => loadSpaceViewer(f.contentPrisma, organization.id, {
    actorId: user.id, actorType: 'user',
  })), /team|membership|admission/i)
})
