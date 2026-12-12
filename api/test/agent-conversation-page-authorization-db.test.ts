import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { listAgentConversationSummariesForUser } from '@nessie/team-admin'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

for (const mutation of ['room-membership', 'participation', 'requested-agent', 'foreign-agent'] as const) {
  databaseTest(`conversation page rechecks ${mutation} after selecting candidate keys`, async () => {
    const prisma = new PrismaClient()
    const organizationId = randomUUID()
    const userIds = [randomUUID(), randomUUID()]
    try {
      await prisma.organization.create({ data: { id: organizationId, name: `page authorization ${organizationId}` } })
      await prisma.user.createMany({ data: userIds.map(id => ({ id, email: `${id}@example.test` })) })
      await prisma.organizationMember.createMany({ data: userIds.map(userId => ({
        organizationId, userId, role: 'member' as const,
      })) })
      const project = await prisma.project.create({ data: { organizationId, name: 'Page authorization' } })
      const team = await prisma.team.create({ data: { name: 'Page authorization', projectId: project.id } })
      await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
      await prisma.teamMember.createMany({ data: userIds.map(userId => ({
        teamId: team.id, userId, role: 'member' as const,
      })) })
      const agents = await Promise.all(userIds.map((ownerUserId, index) => prisma.agent.create({ data: {
        organizationId, projectId: project.id, teamId: team.id, ownerUserId,
        name: `Page agent ${index}`, visibility: 'team',
      } })))
      const agent = agents[0]!
      const foreign = agents[1]!
      const channel = await prisma.channel.create({ data: {
        organizationId, projectId: project.id, teamId: team.id, label: 'Private page room',
        slug: `page-${organizationId}`, visibility: 'private',
        members: { create: userIds.map(userId => ({ userId })) },
        agentBindings: { create: agents.map(row => ({ agentId: row.id })) },
      } })
      const threads = await Promise.all(agents.map(row => prisma.thread.create({ data: {
        channelId: channel.id, agentId: row.id, title: `Conversation ${row.name}`,
      } })))
      await prisma.message.createMany({ data: threads.map(thread => ({
        threadId: thread.id, agentId: agent.id, role: 'assistant' as const, content: 'An attributed update',
        metadata: { agentConversationDelivery: { agentId: agent.id } },
      })) })
      const input = { organizationId, teamId: team.id, userId: userIds[0]!, agentId: agent.id }
      const before = await listAgentConversationSummariesForUser(prisma, input)
      assert.equal(before?.data.length, 2, 'both conversations are initially permitted')
      let interrupted = false
      // Delay the actual hydration query, then change real rows. No query result is fabricated.
      const concurrent = prisma.$extends({ query: { thread: { findMany: async ({ args, query }) => {
        if (!interrupted && args.select?.channel) {
          interrupted = true
          if (mutation === 'room-membership') await prisma.channelMember.deleteMany({
            where: { channelId: channel.id, userId: input.userId },
          })
          else if (mutation === 'participation') await prisma.message.updateMany({
            where: { threadId: threads[1]!.id, agentId: agent.id }, data: { deletedAt: new Date() },
          })
          else await prisma.agent.update({ where: { id: mutation === 'requested-agent' ? agent.id : foreign.id },
            data: { deletedAt: new Date() } })
        }
        return query(args)
      } } } })
      const after = await listAgentConversationSummariesForUser(concurrent as unknown as PrismaClient, input)
      assert.equal(interrupted, true, 'revocation overlaps selection and hydration')
      if (mutation === 'requested-agent') assert.equal(after, null, 'the agent itself is no longer readable')
      else assert.deepEqual((after?.data ?? []).map(row => row.id),
        mutation === 'room-membership' ? [] : [threads[0]!.id])
    } finally {
      await prisma.organization.deleteMany({ where: { id: organizationId } })
      await prisma.user.deleteMany({ where: { id: { in: userIds } } })
      await prisma.$disconnect()
    }
  })
}
