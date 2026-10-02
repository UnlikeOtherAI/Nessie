import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'

import { findEntitledAgent, listAgentsForUser } from '../src/agent-list.js'

/**
 * An organisation owner's agents, against the real database.
 *
 * Deleting an agent sets `deletedAt` and removes its bindings, which made it
 * exactly the unbound agent the owner's widened list reaches — so the Agents
 * list, and every per-agent read built on the same rule, brought it back. A
 * helper an agent spawned stays in the owner's read on purpose: its page is
 * opened from its parent's, and the Agents list leaves it out itself.
 *
 * Cleanup is scoped to this suite's own organisation.
 */

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

type Seed = {
  deletedId: string
  deletedSystemId: string
  helperId: string
  liveId: string
  organizationId: string
  teamId: string
  userId: string
}

const seed = async (prisma: PrismaClient): Promise<Seed> => {
  const suffix = randomUUID()
  const user = await prisma.user.create({
    data: { displayName: 'Owner', email: `agent-list-deleted-${suffix}@example.test` },
  })
  const organization = await prisma.organization.create({ data: { name: `agent-list-deleted-${suffix}` } })
  await prisma.organizationMember.create({
    data: { organizationId: organization.id, role: 'owner', userId: user.id },
  })
  // Agents are listed inside one selected team; `Agent.teamId` names it.
  const teamId = randomUUID()
  const agent = (name: string, extra: Record<string, unknown> = {}) => prisma.agent.create({
    data: { name: `${name} ${suffix}`, organizationId: organization.id, teamId, visibility: 'team', ...extra },
  })
  const live = await agent('Live')
  const deleted = await agent('Deleted', { deletedAt: new Date() })
  const deletedSystem = await agent('Retired built-in', { deletedAt: new Date(), systemManaged: true })
  const helper = await agent('Helper', { parentAgentId: live.id })
  return {
    deletedId: deleted.id,
    deletedSystemId: deletedSystem.id,
    helperId: helper.id,
    liveId: live.id,
    organizationId: organization.id,
    teamId,
    userId: user.id,
  }
}

const cleanup = async (prisma: PrismaClient, seeded: Seed) => {
  await prisma.agent.deleteMany({ where: { organizationId: seeded.organizationId, parentAgentId: { not: null } } })
  await prisma.agent.deleteMany({ where: { organizationId: seeded.organizationId } })
  await prisma.organizationMember.deleteMany({ where: { organizationId: seeded.organizationId } })
  await prisma.organization.deleteMany({ where: { id: seeded.organizationId } })
  await prisma.user.deleteMany({ where: { id: seeded.userId } })
}

runDatabaseTest('a deleted agent never comes back to an organisation owner', async () => {
  const prisma = new PrismaClient()
  const seeded = await seed(prisma)
  try {
    const listed = await listAgentsForUser(prisma, seeded.userId, seeded.organizationId, seeded.teamId, true, true)
    const ids = new Set(listed.map((agent) => agent.id))
    assert.equal(ids.has(seeded.liveId), true, 'a live agent is listed')
    assert.equal(ids.has(seeded.deletedId), false, 'a deleted agent is not')
    assert.equal(ids.has(seeded.deletedSystemId), false, 'nor a retired built-in one')
    // Reached from its parent's page; the Agents list drops helpers itself.
    assert.equal(ids.has(seeded.helperId), true, 'a spawned helper stays reachable')

    const scope = {
      includeSystemManaged: true,
      includeUnbound: true,
      teamId: seeded.teamId,
      organizationId: seeded.organizationId,
      teamId: TEAM_ID,
      userId: seeded.userId,
    }
    assert.equal(await findEntitledAgent(prisma, seeded.deletedId, scope), null,
      'a per-agent read refuses a deleted agent the same way')
    assert.equal((await findEntitledAgent(prisma, seeded.liveId, scope))?.id, seeded.liveId)
  } finally {
    await cleanup(prisma, seeded)
    await prisma.$disconnect()
  }
})
