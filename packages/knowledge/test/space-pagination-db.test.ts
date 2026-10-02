import assert from 'node:assert/strict'
import test from 'node:test'

import { createNativeKnowledgeProvider, loadSpaceViewer } from '../src/index.js'
import { originalKnowledgeFixture } from './original-knowledge-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('shared-space pagination excludes My Docs before counting and keyset selection', async () => {
  const f = await originalKnowledgeFixture('kb-space-page')
  const { prisma, organization, user, project, team } = f
  const [sharedSpace, personalSpace] = await Promise.all([
    prisma.knowledgeSpace.create({
      data: {
        createdBy: user.id,
        name: 'Shared documents',
        organizationId: organization.id,
        projectId: project.id,
        teamId: team.id,
        visibility: 'project',
      },
    }),
    prisma.knowledgeSpace.create({
      data: {
        createdBy: user.id,
        metadata: { personal: true },
        name: 'My Docs',
        organizationId: organization.id,
        projectId: project.id,
        teamId: team.id,
        userId: user.id,
        visibility: 'private',
      },
    }),
  ])
  const provider = f.provider()
  const viewer = await f.run(() => loadSpaceViewer(f.contentPrisma, organization.id, {
    actorId: user.id, actorType: 'user',
  }))

  const shared = await provider.listSpaces({ organizationId: organization.id, viewer })
  assert.deepEqual(shared.data.map((space) => space.id), [sharedSpace.id])
  assert.equal(shared.meta.total, 1)

  const includingPersonal = await provider.listSpaces({
    includePersonal: true,
    organizationId: organization.id,
    viewer,
  })
  assert.deepEqual(
    new Set(includingPersonal.data.map((space) => space.id)),
    new Set([sharedSpace.id, personalSpace.id]),
  )
  assert.equal(includingPersonal.meta.total, 2)
})

dbTest('a member can discover another person\'s explicitly shared My Docs space', async () => {
  const f = await originalKnowledgeFixture('kb-space-share')
  const { prisma, organization, project, team, user: owner, otherUser: grantee } = f
  const personalSpace = await f.run(() => prisma.knowledgeSpace.create({
    data: {
      createdBy: owner.id,
      metadata: { personal: true },
      name: 'Shared personal notes',
      organizationId: organization.id,
      projectId: project.id,
      teamId: team.id,
      userId: owner.id,
      visibility: 'private',
      members: { create: { organizationId: organization.id, userId: grantee.id } },
    },
  }))
  const result = await f.runPeer(async () => createNativeKnowledgeProvider(f.contentPrisma).listSpaces({
    organizationId: organization.id,
    viewer: await loadSpaceViewer(f.contentPrisma, organization.id, {
      actorId: grantee.id, actorType: 'user',
    }),
  }))

  assert.deepEqual(result.data.map((space) => space.id), [personalSpace.id])
  assert.equal(result.meta.total, 1)
})
