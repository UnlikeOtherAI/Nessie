import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import Fastify from 'fastify'
import { registerDashboardRoutes } from '../src/routes/dashboards.js'
import type { DashboardRouteDeps } from '../src/routes/dashboard-route-context.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('a dashboard says whether its reader may edit it', async (t) => {
  const prisma = new PrismaClient()
  const org = await prisma.organization.create({ data: { name: `dashboard-view-only-${randomUUID()}` } })
  const people = await Promise.all(['Author', 'Reader'].map((displayName) => prisma.user.create({
    data: { email: `${randomUUID()}@test.local`, displayName },
  })))
  const [author, reader] = people as [typeof people[number], typeof people[number]]
  t.after(async () => {
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.user.deleteMany({ where: { id: { in: people.map((person) => person.id) } } })
    await prisma.$disconnect()
  })
  await prisma.organizationMember.createMany({ data: people.map((person) => ({
    organizationId: org.id, userId: person.id, role: 'member' as const,
  })) })
  const project = await prisma.project.create({ data: { organizationId: org.id, name: 'Product' } })
  const team = await prisma.team.create({ data: { projectId: project.id, name: 'Team' } })
  await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
  await prisma.projectMember.createMany({ data: people.map((person) => ({
    projectId: project.id, userId: person.id,
  })) })
  const dashboard = await prisma.dashboard.create({ data: {
    organizationId: org.id, projectId: project.id, title: 'Delivery', createdByType: 'user', createdBy: author.id,
  } })

  const app = Fastify()
  t.after(() => app.close())
  let userId = reader.id
  registerDashboardRoutes(app, {
    prisma,
    requireUserActor: () => true,
    requireActorContext: () => ({
      actor: { actorType: 'user', actorId: userId, roles: ['member'] },
      tenant: { organizationId: org.id, teamId: team.id }, actionContext: { requestId: randomUUID() },
    }),
  } as unknown as DashboardRouteDeps)
  const read = async () => {
    const response = await app.inject({ method: 'GET', url: `/api/v1/integrations/dashboards/${dashboard.id}` })
    assert.equal(response.statusCode, 200, response.body)
    return response.json().data as { viewerCanEdit: boolean }
  }

  assert.equal((await read()).viewerCanEdit, false)
  userId = author.id
  assert.equal((await read()).viewerCanEdit, true)
})
