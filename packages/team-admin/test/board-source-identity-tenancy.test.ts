import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { PrismaClient } from '@prisma/client'
import type { Seed } from './board-source-identity-fixture.js'

import { applyInboundItem } from '../src/board-source-apply.js'
import {
  autoMatchIdentitiesByEmail,
  loadIdentityLinks,
} from '../src/board-source-identity.js'
import { putBoardSourceMappings } from '../src/board-source-mapping-writes.js'

import { runDatabaseTest, item, seed, viewerOf, tenantOf, matchScopeOf, context, cleanup } from './board-source-identity-fixture.js'

/**
 * An identity link is keyed by the provider tenant, and saving one re-projects
 * the assignee of every task in every source reading that tenant — in every
 * project. A task's assignee can read it, so a member of project A who maps an
 * upstream person to themselves must not thereby take over that person's
 * tickets in project B.
 */
const seedSecondProjectOnSameTenant = async (prisma: PrismaClient, seeded: Seed) => {
  const project = await prisma.project.create({
    data: { name: `project-b-${randomUUID()}`, organizationId: seeded.organizationId, teamId: seeded.teamId },
  })
  const connection = await prisma.boardSourceConnection.findFirstOrThrow({
    where: { organizationId: seeded.organizationId },
  })
  const source = await prisma.boardSource.create({
    data: {
      projectId: project.id,
      organizationId: seeded.organizationId,
      connectionId: connection.id,
      provider: 'linear',
      name: 'Other team',
      container: { teamId: 'team-2' },
      containerKey: 'team-2',
      createdByUserId: seeded.ownerUserId,
      stateMapping: [
        {
          externalStateId: 'state-todo',
          externalStateName: 'Todo',
          category: 'todo',
          isDefaultForCategory: true,
        },
      ],
    },
  })
  return { projectId: project.id, sourceId: source.id }
}

const seedOtherTeamProjectOnSameTenant = async (prisma: PrismaClient, seeded: Seed) => {
  const project = await prisma.project.create({
    data: { name: `project-other-team-${randomUUID()}`, organizationId: seeded.organizationId },
  })
  const team = await prisma.team.create({ data: { name: 'other-team', projectId: project.id } })
  await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
  await prisma.teamMember.create({ data: { teamId: team.id, userId: seeded.ownerUserId } })
  const connection = await prisma.boardSourceConnection.findFirstOrThrow({
    where: { organizationId: seeded.organizationId },
  })
  const source = await prisma.boardSource.create({
    data: {
      projectId: project.id,
      organizationId: seeded.organizationId,
      connectionId: connection.id,
      provider: 'linear',
      name: 'Other team',
      container: { teamId: 'team-other' },
      containerKey: 'team-other',
      createdByUserId: seeded.ownerUserId,
      stateMapping: [{ externalStateId: 'state-todo', externalStateName: 'Todo',
        category: 'todo', isDefaultForCategory: true }],
    },
  })
  return { projectId: project.id, sourceId: source.id, teamId: team.id }
}

runDatabaseTest('a provider tenant mapping only projects into teams with current local membership', async () => {
  const prisma = new PrismaClient()
  const seeded = await seed(prisma)
  try {
    const other = await seedOtherTeamProjectOnSameTenant(prisma, seeded)
    await applyInboundItem(prisma,
      { ...context(seeded, new Map()), id: other.sourceId, projectId: other.projectId },
      item({ externalId: 'linear-issue-other-team', assignee: {
        externalUserId: 'linear-user-shared-tenant', displayName: 'Pavel Fuchs',
      } }))

    await autoMatchIdentitiesByEmail(prisma, tenantOf(seeded), [{
      externalUserId: 'linear-user-shared-tenant',
      displayName: 'Pavel Fuchs',
      email: seeded.colleagueEmail,
    }], matchScopeOf(seeded))

    const durable = await prisma.boardSourceIdentityLink.findFirstOrThrow({
      where: { organizationId: seeded.organizationId, externalUserId: 'linear-user-shared-tenant' },
    })
    assert.equal(durable.userId, seeded.colleagueUserId)
    const ticket = await prisma.task.findFirstOrThrow({ where: { projectId: other.projectId } })
    assert.equal(ticket.assigneeUserId, null)
    assert.equal((await loadIdentityLinks(prisma, tenantOf(seeded), other.teamId,
      { uoaConfigured: false })).has('linear-user-shared-tenant'), false)
    assert.equal((await loadIdentityLinks(prisma, tenantOf(seeded), seeded.teamId,
      { uoaConfigured: false })).get('linear-user-shared-tenant')?.userId, seeded.colleagueUserId)
  } finally {
    await cleanup(prisma, seeded)
    await prisma.$disconnect()
  }
})

runDatabaseTest('a member of one project cannot remap people for another project on the same tenant', async () => {
  const prisma = new PrismaClient()
  const seeded = await seed(prisma)
  try {
    const other = await seedSecondProjectOnSameTenant(prisma, seeded)
    const ticket = item({
      externalId: 'linear-issue-b',
      assignee: { externalUserId: 'linear-user-7', displayName: 'Somebody Else' },
    })
    await applyInboundItem(
      prisma,
      { ...context(seeded, new Map()), id: other.sourceId, projectId: other.projectId },
      ticket,
    )

    const mapToOwner = {
      stateMapping: [],
      fieldMappings: [],
      identityLinks: [
        { externalUserId: 'linear-user-7', externalDisplayName: 'Somebody Else', userId: seeded.ownerUserId },
      ],
      actorUserId: seeded.ownerUserId,
      viewer: viewerOf(seeded, seeded.ownerUserId),
    }
    const refused = await putBoardSourceMappings(prisma, seeded.projectId, seeded.sourceId, mapToOwner)
    assert.deepEqual(refused, { error: 'IDENTITY_MAPPING_FORBIDDEN' })
    assert.equal(
      await prisma.boardSourceIdentityLink.count({
        where: { organizationId: seeded.organizationId, externalUserId: 'linear-user-7' },
      }),
      0,
    )
    const untouched = await prisma.task.findFirstOrThrow({ where: { projectId: other.projectId } })
    assert.equal(untouched.assigneeUserId, null)

    // The same save by somebody in both projects goes through, and reaches the
    // other project's ticket.
    await prisma.projectMember.create({
      data: { projectId: other.projectId, role: 'member', userId: seeded.ownerUserId },
    })
    const allowed = await putBoardSourceMappings(prisma, seeded.projectId, seeded.sourceId, mapToOwner)
    assert.ok(!('error' in allowed))
    const reassigned = await prisma.task.findFirstOrThrow({ where: { projectId: other.projectId } })
    assert.equal(reassigned.assigneeUserId, seeded.ownerUserId)
  } finally {
    await cleanup(prisma, seeded)
    await prisma.$disconnect()
  }
})

runDatabaseTest('an organisation admin outside the other projects may remap the tenant', async () => {
  const prisma = new PrismaClient()
  const seeded = await seed(prisma)
  try {
    await seedSecondProjectOnSameTenant(prisma, seeded)
    const saved = await putBoardSourceMappings(prisma, seeded.projectId, seeded.sourceId, {
      stateMapping: [],
      fieldMappings: [],
      identityLinks: [
        { externalUserId: 'linear-user-8', externalDisplayName: 'Pavel', userId: seeded.colleagueUserId },
      ],
      actorUserId: seeded.colleagueUserId,
      viewer: viewerOf(seeded, seeded.colleagueUserId, true),
    })
    assert.ok(!('error' in saved))
  } finally {
    await cleanup(prisma, seeded)
    await prisma.$disconnect()
  }
})

runDatabaseTest('a mapping may only name an active member or an agent of the organisation', async () => {
  const prisma = new PrismaClient()
  const seeded = await seed(prisma, { colleagueDeactivated: true })
  const foreign = await prisma.user.create({
    data: { displayName: 'Foreign', email: `foreign-${randomUUID()}@example.test` },
  })
  try {
    const targets = [{ userId: seeded.colleagueUserId }, { userId: foreign.id }, { agentId: randomUUID() }]
    for (const target of targets) {
      const refused = await putBoardSourceMappings(prisma, seeded.projectId, seeded.sourceId, {
        stateMapping: [],
        fieldMappings: [],
        identityLinks: [{ externalUserId: 'linear-user-5', externalDisplayName: 'X', ...target }],
        actorUserId: seeded.ownerUserId,
        viewer: viewerOf(seeded, seeded.ownerUserId, true),
      })
      assert.deepEqual(refused, { error: 'IDENTITY_TARGET_INVALID' }, JSON.stringify(target))
    }
    assert.equal(
      await prisma.boardSourceIdentityLink.count({ where: { organizationId: seeded.organizationId } }),
      0,
    )
  } finally {
    await cleanup(prisma, seeded)
    await prisma.user.delete({ where: { id: foreign.id } })
    await prisma.$disconnect()
  }
})
