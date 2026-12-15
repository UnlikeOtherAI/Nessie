import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema, TeamDirectoryRecordSchema, createApiResponseSchema } from '@nessie/schemas'
import { registerTeamDirectoryRoutes } from '../src/routes/team-directory.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('team creation returns the directory contract with actual regular and organisation-wide member counts', async () => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const organization = await prisma.organization.create({ data: { name: `directory-contract-${suffix}` } })
  const users: string[] = []
  const app = Fastify({ logger: false })
  try {
    for (const role of ['owner', 'member'] as const) {
      const user = await prisma.user.create({ data: {
        email: `directory-${role}-${suffix}@test.local`, displayName: 'Directory fixture',
        organizationMembers: { create: { organizationId: organization.id, role } },
      } })
      users.push(user.id)
    }
    const creatorId = users[0]
    assert.ok(creatorId)
    const selectedProject = await prisma.project.create({ data: {
      name: 'Selected project', organizationId: organization.id,
    } })
    const selectedTeam = await prisma.team.create({ data: {
      name: 'Selected team', projectId: selectedProject.id,
      members: { create: { userId: creatorId, role: 'owner' } },
    } })
    await prisma.project.update({ where: { id: selectedProject.id }, data: { teamId: selectedTeam.id } })
    const project = await prisma.project.create({ data: { name: 'Creation project', organizationId: organization.id } })
    const actor = AuthorizedActionContextSchema.parse({
      actor: { actorId: creatorId, actorType: 'user', roles: ['owner'] },
      tenant: { organizationId: organization.id, projectId: selectedProject.id, teamId: selectedTeam.id },
      actionContext: { requestId: randomUUID() },
    })
    registerTeamDirectoryRoutes(app, { prisma, requireActorContext: () => actor, requireOrgAdmin: () => true })
    for (const organizationWide of [false, true]) {
      const response = await app.inject({ method: 'POST', url: '/api/v1/identity/teams', payload: {
        name: organizationWide ? 'Everyone' : 'Project team', organizationWide,
        ...(organizationWide ? {} : { projectId: project.id }),
      } })
      assert.equal(response.statusCode, 201, response.body)
      const { data } = createApiResponseSchema(TeamDirectoryRecordSchema).parse(response.json())
      assert.equal(data.memberCount, organizationWide ? 2 : 1)
      assert.equal(data.externallyManaged, false)
      assert.equal(typeof data.callProviderAvailability.jitsi, 'boolean')
      assert.equal(data.memberCount, await prisma.teamMember.count({ where: { teamId: data.id } }))
    }
    // The directory read counts members only when the caller asks.
    const directory = async (url: string) => createApiResponseSchema(TeamDirectoryRecordSchema.array())
      .parse((await app.inject({ method: 'GET', url })).json()).data
    assert.ok((await directory('/api/v1/identity/teams')).every((team) => team.memberCount === null))
    for (const team of await directory('/api/v1/identity/teams?memberCounts=true')) {
      assert.equal(team.memberCount, await prisma.teamMember.count({ where: { teamId: team.id } }))
    }
  } finally {
    await app.close()
    await prisma.organization.deleteMany({ where: { id: organization.id } })
    await prisma.user.deleteMany({ where: { id: { in: users } } })
    await prisma.$disconnect()
  }
})
