import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import { cloneAgentRecord } from '../src/services/agent-management.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
dbTest('concurrent clones allocate distinct generated names within the source team', async () => {
  const prisma = new PrismaClient()
  const org = await prisma.organization.create({ data: { name: `clone-names-${randomUUID()}` } })
  const user = await prisma.user.create({ data: { displayName: 'Clone owner', email: `${randomUUID()}@test.local` } })
  try {
    await prisma.organizationMember.create({ data: { organizationId: org.id, userId: user.id, role: 'member' } })
    const project = await prisma.project.create({ data: { organizationId: org.id, name: 'Clone team' } })
    const team = await prisma.team.create({ data: { projectId: project.id, name: 'Clone team' } })
    await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
    await prisma.teamMember.create({ data: { teamId: team.id, userId: user.id } })
    const source = await prisma.agent.create({ data: { organizationId: org.id, ownerUserId: user.id,
      teamId: team.id, name: 'Research', visibility: 'private', voiceName: 'Kore', speakingStyle: 'Calm and brief' } })
    await prisma.agent.create({ data: { organizationId: org.id, ownerUserId: user.id,
      teamId: team.id, name: 'Research (copy 2)', visibility: 'private' } })
    const clones = await Promise.all([0, 1].map(() => cloneAgentRecord(prisma, source.id, org.id, user.id)))
    assert.deepEqual(new Set(clones.map((clone) => clone?.name)),
      new Set(['Research (copy)', 'Research (copy 3)']))
    for (const clone of clones) {
      assert.equal(clone?.visibility, 'private')
      assert.equal(clone?.ownerUserId, user.id)
      assert.equal(clone?.voiceName, 'Kore')
      assert.equal(clone?.speakingStyle, 'Calm and brief')
      const storedClone = await prisma.agent.findUniqueOrThrow({ where: { id: clone!.id } })
      assert.equal(storedClone.modelSubscriptionId, null)
      assert.equal(storedClone.localInferenceBindingId, null)
      const home = await prisma.agentBinding.findFirstOrThrow({ where: { agentId: clone!.id },
        select: { channel: { select: { visibility: true, members: { select: { userId: true } } } } } })
      assert.equal(home.channel.visibility, 'private')
      assert.deepEqual(home.channel.members.map((row) => row.userId), [user.id])
    }
    assert.equal((await prisma.agent.findUniqueOrThrow({ where: { id: source.id } })).name, 'Research')
  } finally {
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.user.delete({ where: { id: user.id } })
    await prisma.$disconnect()
  }
})
