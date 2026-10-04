import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'

import { getPlan, listPlans } from '../src/services/plans.js'
import { acquireResourceLock, listResourceLocks } from '../src/services/resource-locks.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

/**
 * Plans and resource locks are team content (docs/standards/team-model.md): an
 * owner standing in one team neither lists nor opens another team's, and a
 * lock is taken only for an agent working in the selected team.
 */
dbTest('plans and resource locks stay in their team, for an owner too', async () => {
  const prisma = new PrismaClient()
  const organization = await prisma.organization.create({ data: { name: `plans ${randomUUID()}` } })
  const owner = await prisma.user.create({
    data: { displayName: 'Owner', email: `plans-${randomUUID()}@example.test` },
  })
  try {
    await prisma.organizationMember.create({ data: { organizationId: organization.id, role: 'owner', userId: owner.id } })
    const team = async (name: string) => {
      const project = await prisma.project.create({ data: { name, organizationId: organization.id } })
      const id = (await prisma.team.create({ data: { name, projectId: project.id } })).id
      await prisma.project.update({ where: { id: project.id }, data: { teamId: id } })
      return id
    }
    const [teamA, teamB] = [await team('A'), await team('B')]
    const plan = (teamId: string) => prisma.plan.create({
      data: {
        createdByActorId: owner.id, createdByActorType: 'user', goal: 'Ship', organizationId: organization.id, teamId,
      },
    })
    const [planA, planB] = [await plan(teamA), await plan(teamB)]
    const listed = (await listPlans(prisma, organization.id, owner.id, undefined, { teamId: teamA })).map((p) => p.id)
    assert.ok(listed.includes(planA.id) && !listed.includes(planB.id), 'Team A lists its own plan only')
    assert.equal(await getPlan(prisma, organization.id, planB.id, owner.id, undefined, teamA), null,
      'Team B’s plan answers as missing')

    const agentB = await prisma.agent.create({ data: { name: 'B agent', organizationId: organization.id, teamId: teamB } })
    assert.equal(await acquireResourceLock(prisma, organization.id, {
      agentId: agentB.id, resourcePath: 'repo/main', teamId: teamA,
    }), 'agent_not_found', 'another team’s agent answers as a missing one')
    const lock = await acquireResourceLock(prisma, organization.id, {
      agentId: agentB.id, resourcePath: 'repo/main', teamId: teamB,
    })
    assert.ok(lock && lock !== 'agent_not_found')
    assert.deepEqual(await listResourceLocks(prisma, organization.id, { teamId: teamA }), [])
    // The same path in Team A is Team A's resource: Team B's lock does not block it.
    const agentA = await prisma.agent.create({ data: { name: 'A agent', organizationId: organization.id, teamId: teamA } })
    const lockA = await acquireResourceLock(prisma, organization.id, {
      agentId: agentA.id, resourcePath: 'repo/main', teamId: teamA,
    })
    assert.ok(lockA && lockA !== 'agent_not_found', 'no conflict across teams')
    assert.equal(await acquireResourceLock(prisma, organization.id, {
      agentId: agentA.id, resourcePath: 'repo/main', teamId: teamA,
    }), null, 'but a second exclusive lock in the same team conflicts')
    assert.deepEqual((await listResourceLocks(prisma, organization.id, { teamId: teamB })).map((l) => l.id), [lock.id])
  } finally {
    await prisma.project.updateMany({ where: { organizationId: organization.id }, data: { teamId: null } })
    await prisma.organization.delete({ where: { id: organization.id } }).catch(() => undefined)
    await prisma.user.delete({ where: { id: owner.id } }).catch(() => undefined)
    await prisma.$disconnect()
  }
})
