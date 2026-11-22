import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import Fastify, { type LightMyRequestResponse } from 'fastify'
import { PrismaClient } from '@prisma/client'
import { parseOrganizationId, parseTeamId, type AuthorizedActionContext } from '@nessie/schemas'

import { retireAgentMailbox, updateAgentMailbox } from '@nessie/team-admin'

import { registerAgentMailboxRoutes } from '../src/routes/agent-mailbox.js'

/**
 * The team is the data boundary (docs/standards/team-model.md) for an agent's
 * mailbox lifecycle too, through the real routes and database. An
 * organisation owner or admin standing in Team B allocates no address for a
 * Team A agent by reading it, and changes or retires none of its mailbox: each
 * answer is the one an unknown agent gets, and nothing is written. Standing in
 * Team A, the same person does all three.
 */
const dbTest = process.env.DATABASE_URL ? test : test.skip

const seed = async (prisma: PrismaClient, role: 'admin' | 'owner') => {
  const organizationId = randomUUID()
  const userId = randomUUID()
  await prisma.organization.create({ data: { id: organizationId, name: `mailbox-boundary-${organizationId}` } })
  await prisma.user.create({ data: { displayName: `Organisation ${role}`, email: `${userId}@test.local`, id: userId } })
  await prisma.organizationMember.create({ data: { organizationId, role, userId } })
  const makeTeam = async (name: string) => {
    const project = await prisma.project.create({ data: { name: `${name} anchor`, organizationId } })
    const team = await prisma.team.create({ data: { name, projectId: project.id, externalTeamId: randomUUID() } })
    await prisma.teamMember.create({ data: { teamId: team.id, userId } })
    return { project, team }
  }
  const a = await makeTeam('Team A')
  const b = await makeTeam('Team B')
  const agent = await prisma.agent.create({
    data: { name: 'Support', organizationId, projectId: a.project.id, role: 'assistant', teamId: a.team.id },
  })
  return { a, agent, b, organizationId, role, userId }
}

type Fixture = Awaited<ReturnType<typeof seed>>

const cleanup = async (prisma: PrismaClient, fixture: Fixture) => {
  // A mailbox holds its channel with ON DELETE RESTRICT, so the pair goes first.
  const mailboxes = await prisma.agentMailbox.findMany({
    select: { channelId: true, id: true },
    where: { organizationId: fixture.organizationId },
  })
  for (const mailbox of mailboxes) {
    await prisma.agentMailbox.delete({ where: { id: mailbox.id } })
    await prisma.channel.delete({ where: { id: mailbox.channelId } }).catch(() => undefined)
  }
  await prisma.organization.deleteMany({ where: { id: fixture.organizationId } })
  await prisma.user.deleteMany({ where: { id: fixture.userId } })
}

const actorIn = (fixture: Fixture, teamId: string): AuthorizedActionContext => ({
  actionContext: { requestId: `req-${randomUUID()}`, teamId: parseTeamId(teamId) },
  actor: { actorId: fixture.userId, actorType: 'user', roles: [fixture.role] },
  tenant: { organizationId: parseOrganizationId(fixture.organizationId), teamId: parseTeamId(teamId) },
})

for (const role of ['admin', 'owner'] as const) {
  dbTest(`an organisation ${role} standing in another team gives a team's agent no address, and changes none`, async () => {
    const prisma = new PrismaClient()
    const fixture = await seed(prisma, role)
    const app = Fastify({ logger: false })
    const state = { actor: actorIn(fixture, fixture.b.team.id) }
    registerAgentMailboxRoutes(app, {
      config: {
        email: {
          domain: 'mail.example.test',
          inboundBucket: 'inbound',
          sesRegion: 'eu-west-1',
          snsTopicArn: 'arn:aws:sns:eu-west-1:000000000000:inbound',
        },
      },
      prisma,
      requireActorContext: () => state.actor,
      requireOrgAdmin: () => true,
    } as never)
    const call = (method: 'DELETE' | 'GET' | 'PATCH', agentId: string, payload?: object) =>
      app.inject({ method, payload, url: `/api/agents/${agentId}/mailbox` })
    const sameAsMissing = (refused: LightMyRequestResponse, missing: LightMyRequestResponse, what: string) => {
      assert.equal(refused.statusCode, 404, `${what} reached a Team A agent from Team B: ${refused.statusCode}`)
      assert.deepEqual(refused.json(), missing.json(), `${what}: a sibling team's agent answers as an unknown one`)
    }
    try {
      sameAsMissing(await call('GET', fixture.agent.id), await call('GET', randomUUID()), 'read')
      assert.equal(await prisma.agentMailbox.count({ where: { organizationId: fixture.organizationId } }), 0)
      assert.equal(await prisma.channel.count({ where: { organizationId: fixture.organizationId } }), 0)

      state.actor = actorIn(fixture, fixture.a.team.id)
      const created = await call('GET', fixture.agent.id)
      assert.equal(created.statusCode, 200, created.body)
      const record = created.json().data
      assert.equal(record.address, `${record.id}@agent.mail.example.test`)
      assert.equal(record.enabled, false, 'an allocated address receives nothing yet')
      assert.equal(record.senderName, 'Support - Team A')
      assert.equal((await call('GET', fixture.agent.id)).json().data.id, record.id, 'a second read allocates nothing')

      state.actor = actorIn(fixture, fixture.b.team.id)
      const change = { sendPolicy: 'auto' }
      sameAsMissing(await call('PATCH', fixture.agent.id, change), await call('PATCH', randomUUID(), change), 'change')
      sameAsMissing(await call('DELETE', fixture.agent.id), await call('DELETE', randomUUID()), 'retire')
      const mailbox = await prisma.agentMailbox.findFirstOrThrow({ where: {
        agentId: fixture.agent.id, teamId: fixture.a.team.id, principalUserId: null,
      } })
      assert.equal(await updateAgentMailbox(prisma, {
        mailboxId: mailbox.id, organizationId: fixture.organizationId,
        sendPolicy: 'auto', teamId: fixture.b.team.id,
      }), null, 'the shared service refuses before mutating a sibling team mailbox')
      assert.equal(await retireAgentMailbox(prisma, {
        mailboxId: mailbox.id, organizationId: fixture.organizationId, teamId: fixture.b.team.id,
      }), false, 'the shared service cannot retire a sibling team mailbox')
      const untouched = await prisma.agentMailbox.findFirstOrThrow({
        select: { retiredAt: true, sendPolicy: true },
        where: { agentId: fixture.agent.id, teamId: fixture.a.team.id, principalUserId: null },
      })
      assert.deepEqual(untouched, { retiredAt: null, sendPolicy: 'approval' })

      state.actor = actorIn(fixture, fixture.a.team.id)
      const changed = await call('PATCH', fixture.agent.id, change)
      assert.equal(changed.statusCode, 200, changed.body)
      assert.equal(changed.json().data.sendPolicy, 'auto')
      const retired = await call('DELETE', fixture.agent.id)
      assert.equal(retired.statusCode, 204, retired.body)
    } finally {
      await app.close()
      await cleanup(prisma, fixture)
      await prisma.$disconnect()
    }
  })
}
