import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import Fastify from 'fastify'
import { PrismaClient } from '@prisma/client'
import { AgentCatalogueRecordSchema, AuthorizedActionContextSchema } from '@nessie/schemas'
import { createLivePersonDisplayResolver } from '@nessie/team-admin'
import { registerAgentIndexRoutes } from '../src/routes/agent-index.js'
import type { RouteDeps } from '../src/routes/types.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('the complete row response includes owner sources and page availability', async () => {
  const prisma = new PrismaClient({ log: [{ emit: 'event', level: 'query' }] })
  let queries = 0
  let drain: (() => void) | undefined
  prisma.$on('query', event => {
    if (event.query.includes('list_response_marker')) drain?.()
    else queries++
  })
  const flush = async () => {
    const seen = new Promise<void>(resolve => { drain = resolve })
    await prisma.$queryRaw`SELECT 1 AS list_response_marker`
    await seen
  }
  const org = await prisma.organization.create({ data: { name: `response-${randomUUID()}` } })
  const user = await prisma.user.create({ data: { email: `${randomUUID()}@example.test`, displayName: 'Owner' } })
  const app = Fastify()
  try {
    const project = await prisma.project.create({ data: { organizationId: org.id, name: 'Selected' } })
    const team = await prisma.team.create({ data: { projectId: project.id, name: 'Selected' } })
    await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
    await prisma.organizationMember.create({ data: { organizationId: org.id, userId: user.id, role: 'owner' } })
    await prisma.teamMember.create({ data: { teamId: team.id, userId: user.id, role: 'owner' } })
    await prisma.agent.createMany({ data: Array.from({ length: 100 }, (_, index) => ({
      name: `Agent ${String(index).padStart(3, '0')}`, organizationId: org.id, teamId: team.id, ownerUserId: user.id,
    })) })
    await prisma.agent.create({ data: { organizationId: org.id, name: 'AAA Personal', systemManaged: true,
      agentKind: 'personal_assistant', systemSlug: 'personal-assistant',
      surfacePolicy: 'dm_only', delegationMode: 'act_as_requesting_user' } })
    const actor = AuthorizedActionContextSchema.parse({
      actor: { actorType: 'user', actorId: user.id, roles: ['owner'] },
      tenant: { organizationId: org.id, teamId: team.id }, actionContext: { requestId: 'response-budget' } })
    registerAgentIndexRoutes(app, { prisma, personDisplays: createLivePersonDisplayResolver(),
      requireActorContext: () => actor } as unknown as RouteDeps)
    const overBudget: string[] = []
    for (const mode of ['ordinary', 'mixed']) for (const limit of [1, 25, 100]) {
      await flush(); queries = 0
      const response = await app.inject({ method: 'GET',
        url: `/api/agents?scope=all&listTab=all&projection=list-row&limit=${limit}${mode === 'ordinary' ? '&q=Agent' : ''}` })
      await flush()
      assert.equal(response.statusCode, 200, response.body)
      const rows = response.json().data as Array<Record<string, unknown>>
      assert.equal(rows.length, limit)
      assert.ok(rows.every(row => !('createdAt' in row) && !('systemPrompt' in row)), 'only list fields')
      if (mode === 'ordinary') {
        assert.ok(rows.every(row => (row.owner as { avatarSource: string }).avatarSource === 'none'))
      } else {
        assert.ok(rows[0]?.availability, 'a built-in availability arrives with its row')
      }
      console.log(`agents endpoint: ${mode}, ${limit} rows, ${queries} database queries, 0 UOA calls (local mode)`)
      if (queries > 6) overBudget.push(`${mode}: ${limit} rows, ${queries} queries`)
    }
    const legacy = await app.inject({ method: 'GET', url: '/api/agents?scope=all&listTab=all&limit=1&q=Agent' })
    assert.equal(legacy.statusCode, 200, legacy.body)
    AgentCatalogueRecordSchema.array().parse(legacy.json().data)
    assert.deepEqual(overBudget, [], 'the complete list response must use six database queries or fewer')
  } finally {
    await app.close()
    await prisma.agent.deleteMany({ where: { organizationId: org.id } })
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.user.delete({ where: { id: user.id } })
    await prisma.$disconnect()
  }
})
