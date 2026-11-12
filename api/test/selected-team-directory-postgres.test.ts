import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext, TeamMemberRecord, UserRecord } from '@nessie/schemas'
import { registerUserRoutes } from '../src/routes/users.js'
import type { RouteDeps } from '../src/routes/types.js'
import { createUoaIdentityDirectory } from '../src/services/uoa-identity-directory.js'
import { actorContextFor, withUoaEnv, rosterDeps, json, externalOrgId, externalTeamId } from './uoa-team-members-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

for (const bound of [false, true]) {
  dbTest(`${bound ? 'UOA' : 'local'} product directory never discloses sibling-team rooms or people`, async () => {
    const run = async () => {
      const prisma = new PrismaClient()
      const organizationId = randomUUID()
      const projects = [randomUUID(), randomUUID()]
      const teams = [randomUUID(), randomUUID()]
      const users = [randomUUID(), randomUUID(), randomUUID()]
      const channels = Array.from({ length: 6 }, () => randomUUID())
      const roster: TeamMemberRecord[] = users.slice(0, 2).map((userId, i) => ({
        uoaSub: `ten-directory-${userId}`, displayName: `Person ${i}`, status: 'ACTIVE', orgRole: 'member',
      }))
      try {
        await prisma.organization.create({ data: { id: organizationId,
          ...(bound ? { externalOrgId } : { name: 'Directory test' }) } })
        for (const i of [0, 1]) {
          await prisma.project.create({ data: { id: projects[i]!, name: `Project ${i}`, organizationId } })
          await prisma.team.create({ data: { id: teams[i]!, projectId: projects[i]!,
            ...(bound ? { externalOrgId, externalTeamId: i === 0 ? externalTeamId : 'team_sibling' }
              : { name: `Team ${i}` }) } })
          await prisma.project.update({ where: { id: projects[i]! }, data: { teamId: teams[i]! } })
        }
        for (const [i, userId] of users.entries()) {
          await prisma.user.create({ data: { id: userId, ...(bound
            ? { uoaSub: `ten-directory-${userId}` }
            : { displayName: `Person ${i}`, email: `${userId}@example.test`,
              organizationMembers: { create: { organizationId, role: 'member' } },
              teamMembers: { create: [0, 1].filter(team => team === 1 || i < 2)
                .map(team => ({ teamId: teams[team]!, role: 'member' as const })) } }) } })
        }
        for (const [i, channelId] of channels.entries()) {
          const team = i < 3 ? 0 : 1
          await prisma.channel.create({ data: { id: channelId, organizationId,
            projectId: projects[team]!, teamId: teams[team]!, label: `Room ${i}`, slug: channelId,
            type: i % 3 === 2 ? 'dm' : 'standard', visibility: i % 3 === 0 ? 'public' : 'private',
            ...(i % 3 === 2 ? { dmKey: `ten-directory:${channelId}` } : {}),
            members: { create: (i === 1 ? [users[1]!] : [users[0]!, users[1]!])
              .map(userId => ({ userId })) } } })
        }
        const directory = bound ? createUoaIdentityDirectory({ rosterDeps: rosterDeps([], call => {
          assert.equal(new URL(call.url).pathname, `/org/organisations/${externalOrgId}/teams/${externalTeamId}/members`)
          return json({ data: roster.map(person => ({ subject: person.uoaSub,
            identity: { displayName: person.displayName }, status: person.status, orgRole: person.orgRole })),
          meta: { hasMore: false } })
        }) }) : undefined
        for (const role of ['admin', 'member']) {
          const actor: AuthorizedActionContext = { actor: { actorId: users[0]!, actorType: 'user', roles: [role] },
            tenant: { organizationId, teamId: teams[0]!, projectId: projects[0]! },
            actionContext: bound ? actorContextFor([role]).actionContext : { requestId: randomUUID() } }
          const app = Fastify()
          registerUserRoutes(app, { prisma, requireActorContext: () => actor } as unknown as RouteDeps, directory)
          try {
            const response = await app.inject({ url: '/api/users' })
            assert.equal(response.statusCode, 200, response.body)
            const people = response.json().data as UserRecord[]
            assert.deepEqual(people.map(person => person.id).sort(), users.slice(0, 2).sort())
            const shared = people.find(person => person.id === users[1])!
            assert.deepEqual([...shared.channelIds].sort(),
              (role === 'admin' ? channels.slice(0, 3) : [channels[0]!, channels[2]!]).sort())
            assert.ok(people.every(person =>
              person.channelIds.every(channelId => channels.slice(0, 3).includes(channelId))))
          } finally { await app.close() }
        }
        if (bound) assert.equal(await prisma.organizationMember.count({ where: { organizationId } }), 0)
      } finally {
        await prisma.channelMember.deleteMany({ where: { channelId: { in: channels } } })
        await prisma.channel.deleteMany({ where: { organizationId } })
        await prisma.teamMember.deleteMany({ where: { teamId: { in: teams } } })
        await prisma.project.updateMany({ where: { id: { in: projects } }, data: { teamId: null } })
        await prisma.team.deleteMany({ where: { id: { in: teams } } })
        await prisma.project.deleteMany({ where: { id: { in: projects } } })
        await prisma.organizationMember.deleteMany({ where: { organizationId } })
        await prisma.user.deleteMany({ where: { id: { in: users } } })
        await prisma.organization.deleteMany({ where: { id: organizationId } })
        await prisma.$disconnect()
      }
    }
    if (bound) await withUoaEnv(run)
    else await run()
  })
}
