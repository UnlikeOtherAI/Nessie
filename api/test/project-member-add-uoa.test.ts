import assert from 'node:assert/strict'
import test from 'node:test'

import Fastify from 'fastify'
import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext, TeamMemberRecord } from '@nessie/schemas'

import { registerProjectRoutes } from '../src/routes/projects.js'

/**
 * In a UOA-bound organisation the people picker lists the selected team's UOA
 * directory, which includes people who have never signed in to Nessie. They
 * have a principal reference but no local `OrganizationMember` row, and adding
 * one of them to a project must still succeed.
 */

const organizationId = '00000000-0000-4000-8000-0000000000f1'
const teamId = '00000000-0000-4000-8000-0000000000f2'
const projectId = '00000000-0000-4000-8000-0000000000f3'
const actorId = '00000000-0000-4000-8000-0000000000f4'
const newcomerId = '00000000-0000-4000-8000-0000000000f5'
const strangerId = '00000000-0000-4000-8000-0000000000f6'
const externalOrgId = 'org_kilo'
const externalTeamId = 'team_sales'

const directory: TeamMemberRecord[] = [
  { uoaSub: 'sub_actor', orgRole: 'admin', displayName: 'Actor', email: 'actor@example.com' },
  { uoaSub: 'sub_newcomer', orgRole: 'member', displayName: 'Newcomer', email: 'new@example.com' },
] as TeamMemberRecord[]

const makeApp = (bound: boolean) => {
  const created: Array<Record<string, unknown>> = []
  const users = [
    { id: actorId, uoaSub: 'sub_actor' },
    { id: newcomerId, uoaSub: 'sub_newcomer' },
  ]
  const prisma = {
    organization: { findUnique: async () => ({ externalOrgId: bound ? externalOrgId : null }) },
    // The newcomer has never signed in, so no local organisation membership.
    organizationMember: {
      count: async ({ where }: { where: { userId: string } }) => (where.userId === actorId ? 1 : 0),
    },
    project: {
      findFirst: async () => ({ id: projectId, teamId, teams: [], visibility: 'public' }),
    },
    projectMember: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        created.push(data)
        return data
      },
    },
    team: { findFirst: async () => ({ externalTeamId }) },
    user: {
      findMany: async () => users.map((user) => ({
        ...user, channelMembers: [], createdAt: new Date(), statuses: [], updatedAt: new Date(),
      })),
      upsert: async ({ where }: { where: { uoaSub: string } }) =>
        users.find((user) => user.uoaSub === where.uoaSub),
    },
  } as unknown as PrismaClient

  const app = Fastify({ logger: false })
  registerProjectRoutes(app, {
    prisma,
    requireActorContext: () => ({
      actionContext: {
        requestId: 'request-project-member-add',
        uoaIdentity: { organizationId: externalOrgId, teamId: externalTeamId, sub: 'sub_actor' },
      },
      actor: { actorId, actorType: 'user', roles: ['admin'] },
      tenant: { organizationId, teamId },
    }) as unknown as AuthorizedActionContext,
    requireProjectModifier: async () => true,
    resolveMembershipRole: () => 'member',
    MEMBERSHIP_ROLES: ['owner', 'admin', 'member'],
    uoaIdentityDirectory: { listCurrent: async () => directory },
  } as unknown as Parameters<typeof registerProjectRoutes>[1])
  return { app, created }
}

const add = (app: ReturnType<typeof makeApp>['app'], userId: string) =>
  app.inject({ method: 'POST', url: `/api/v1/tasks/projects/${projectId}/members`, payload: { userId } })

test('a UOA team member who has never signed in can be added to a project', async () => {
  const { app, created } = makeApp(true)
  try {
    const response = await add(app, newcomerId)
    assert.equal(response.statusCode, 201, response.body)
    assert.deepEqual(created, [{ projectId, userId: newcomerId, role: 'member' }])
  } finally {
    await app.close()
  }
})

test('someone outside the UOA team directory is still refused', async () => {
  const { app, created } = makeApp(true)
  try {
    const response = await add(app, strangerId)
    assert.equal(response.statusCode, 404, response.body)
    assert.equal(response.json().error.code, 'USER_NOT_FOUND')
    assert.deepEqual(created, [])
  } finally {
    await app.close()
  }
})

test('an unbound organisation still requires a local organisation membership', async () => {
  const { app, created } = makeApp(false)
  try {
    assert.equal((await add(app, newcomerId)).statusCode, 404)
    assert.equal((await add(app, actorId)).statusCode, 201)
    assert.deepEqual(created, [{ projectId, userId: actorId, role: 'member' }])
  } finally {
    await app.close()
  }
})
