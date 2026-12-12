import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema, UserRecordSchema, createApiResponseSchema } from '@nessie/schemas'
import { registerUserRoutes } from '../src/routes/users.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('New message lists local teammates and their selected-team channels for owners and members', async () => {
  const prisma = new PrismaClient()
  const app = Fastify()
  const org = await prisma.organization.create({ data: { name: 'Directory fixture ' + randomUUID() } })
  const userIds: string[] = []
  try {
    const person = async (name: string, role: 'owner' | 'member' = 'member') => {
      const row = await prisma.user.create({ data: {
        displayName: name, email: randomUUID() + '@example.test',
        organizationMembers: { create: { organizationId: org.id, role } },
      } })
      userIds.push(row.id)
      return row.id
    }
    const owner = await person('Owner', 'owner')
    const member = await person('Member of both teams')
    const team = async (name: string) => {
      const colleague = await person(name + ' colleague')
      const project = await prisma.project.create({ data: { name, organizationId: org.id } })
      const team = await prisma.team.create({ data: { name, projectId: project.id,
        members: { create: [owner, member, colleague].map(userId => ({ userId })) } } })
      await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
      const room = await prisma.channel.create({ data: { label: name, slug: 'general',
        projectId: project.id, teamId: team.id, organizationId: org.id,
        members: { create: [owner, member, colleague].map(userId => ({ userId })) } } })
      return { id: team.id, colleague, channelId: room.id }
    }
    const teams = [await team('Apricot'), await team('Juniper')]
    let actor = AuthorizedActionContextSchema.parse({ tenant: { organizationId: org.id, teamId: teams[0]!.id },
      actor: { actorType: 'user', actorId: owner, roles: ['owner'] }, actionContext: { requestId: randomUUID() } })
    registerUserRoutes(app, { prisma, requireActorContext: () => actor } as Parameters<typeof registerUserRoutes>[1])
    for (const selected of teams) {
      for (const role of ['owner', 'member'] as const) {
        actor = { ...actor, tenant: { organizationId: org.id, teamId: selected.id },
          actor: { actorType: 'user', actorId: role === 'owner' ? owner : member, roles: [role] } }
        const response = await app.inject({ method: 'GET', url: '/api/v1/identity/users' })
        assert.equal(response.statusCode, 200, response.body)
        const { data } = createApiResponseSchema(UserRecordSchema.array()).parse(response.json())
        assert.deepEqual(data.map(user => user.id).sort(), [owner, member, selected.colleague].sort())
        for (const entry of data) assert.deepEqual(entry.channelIds, [selected.channelId])
      }
    }
  } finally {
    await app.close()
    await prisma.project.updateMany({ where: { organizationId: org.id }, data: { teamId: null } })
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.user.deleteMany({ where: { id: { in: userIds } } })
    await prisma.$disconnect()
  }
})
