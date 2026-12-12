import assert from 'node:assert/strict'
import test from 'node:test'

import Fastify, { type FastifyReply } from 'fastify'
import { PrismaClient } from '@prisma/client'
import {
  parseOrganizationId,
  parseProjectId,
  parseTeamId,
  type AuthorizedActionContext,
} from '@nessie/schemas'

import { registerTeamRoutes } from '../src/sections/identity/routes/teams.js'

/**
 * `POST /api/v1/identity/teams/:teamId/members` on an install with no sign-in provider:
 * adding somebody who is already in the team is a `409 USER_ALREADY_IN_TEAM`
 * the caller can act on — never the unique index surfacing as a 500 — and it
 * leaves their one membership as it was. Against a real database because the
 * conflict is the unique index's, including when two adds race.
 */

const suite = 'c4f9'
const id = (n: string) => `00000000-0000-4000-8000-${suite}${n}`
const orgId = id('00000001')
const projectId = id('00000002')
const teamId = id('00000003')
const ownerId = id('00000010')
const memberId = id('00000011')
const racerId = id('00000012')
const userIds = [ownerId, memberId, racerId]

const MEMBERSHIP_ROLES = ['owner', 'admin', 'member', 'viewer'] as const

const dbTest = process.env.DATABASE_URL ? test : test.skip

const owner: AuthorizedActionContext = {
  actor: { actorType: 'user', actorId: ownerId, roles: ['owner'] },
  tenant: {
    organizationId: parseOrganizationId(orgId),
    projectId: parseProjectId(projectId),
    teamId: parseTeamId(teamId),
  },
  actionContext: { requestId: `req-team-add-${suite}`, teamId: parseTeamId(teamId) },
} as AuthorizedActionContext

const cleanup = async (prisma: PrismaClient) => {
  await prisma.teamMember.deleteMany({ where: { teamId } })
  await prisma.team.deleteMany({ where: { id: teamId } })
  await prisma.project.deleteMany({ where: { id: projectId } })
  await prisma.organizationMember.deleteMany({ where: { userId: { in: userIds } } })
  await prisma.user.deleteMany({ where: { id: { in: userIds } } })
  await prisma.organization.deleteMany({ where: { id: orgId } })
}

const seed = async (prisma: PrismaClient) => {
  await prisma.organization.create({ data: { id: orgId, name: `org-team-add-${suite}` } })
  await prisma.user.createMany({
    data: userIds.map((userId, index) => ({
      displayName: `Person ${index}`,
      email: `team-add-${suite}-${index}@test.local`,
      id: userId,
    })),
  })
  await prisma.organizationMember.createMany({
    data: [
      { organizationId: orgId, role: 'owner', userId: ownerId },
      { organizationId: orgId, role: 'member', userId: memberId },
      { organizationId: orgId, role: 'member', userId: racerId },
    ],
  })
  await prisma.project.create({ data: { id: projectId, name: `p-${suite}`, organizationId: orgId } })
  await prisma.team.create({ data: { id: teamId, name: `Sales ${suite}`, projectId } })
  await prisma.teamMember.create({ data: { role: 'owner', teamId, userId: ownerId } })
}

type Answer = { body: { error?: { code: string; message: string } }; status: number }

const withApp = async (run: (add: (userId: string) => Promise<Answer>, prisma: PrismaClient) => Promise<void>) => {
  const prisma = new PrismaClient()
  const app = Fastify({ logger: false })
  try {
    await cleanup(prisma)
    await seed(prisma)
    void app.register(async (scoped) => {
      registerTeamRoutes(scoped, {
      MEMBERSHIP_ROLES,
      prisma,
      requireActorContext: () => owner,
      requireOrgAdmin: () => assert.fail('adding a team member is the owner’s'),
      requireOwner: (context: AuthorizedActionContext, reply: FastifyReply) => {
        if (context.actor.roles?.includes('owner')) return true
        void reply.code(403).send({ error: { code: 'FORBIDDEN' } })
        return false
      },
      resolveMembershipRole: (role: string | undefined) =>
        (MEMBERSHIP_ROLES as readonly string[]).includes(role ?? 'member') ? role ?? 'member' : null,
    } as unknown as Parameters<typeof registerTeamRoutes>[1])
    }, { prefix: '/api/v1/identity' })
    await run(async (userId) => {
      const res = await app.inject({
        method: 'POST',
        payload: { role: 'member', userId },
        url: `/api/v1/identity/teams/${teamId}/members`,
      })
      return { body: res.json() as Answer['body'], status: res.statusCode }
    }, prisma)
  } finally {
    await app.close()
    await cleanup(prisma)
    await prisma.$disconnect()
  }
}

dbTest('adding somebody already in the team is a named 409 that changes nothing', async () => {
  await withApp(async (add, prisma) => {
    assert.equal((await add(memberId)).status, 201)
    const again = await add(memberId)
    assert.equal(again.status, 409)
    assert.equal(again.body.error?.code, 'USER_ALREADY_IN_TEAM')
    assert.equal(again.body.error?.message, 'This person is already in this team.')
    const rows = await prisma.teamMember.findMany({ where: { teamId, userId: memberId } })
    assert.equal(rows.length, 1)
    assert.equal(rows[0]?.role, 'member')
    // The team's owner was never touched by either request.
    assert.equal((await prisma.teamMember.count({ where: { teamId } })), 2)
  })
})

dbTest('of two adds racing for the same person, one lands and the other is the 409', async () => {
  await withApp(async (add, prisma) => {
    const answers = await Promise.all([add(racerId), add(racerId)])
    assert.deepEqual(answers.map((answer) => answer.status).sort(), [201, 409])
    assert.equal(answers.find((answer) => answer.status === 409)?.body.error?.code, 'USER_ALREADY_IN_TEAM')
    assert.equal(await prisma.teamMember.count({ where: { teamId, userId: racerId } }), 1)
  })
})
