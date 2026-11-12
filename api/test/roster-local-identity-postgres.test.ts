import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import {
  listTeamMembersWithLocalReferences, listOrganisationMembersWithLocalReferences,
  UoaRosterIdentityError, UoaRosterRejectedError,
} from '@nessie/team-admin'
import { readLinearSourceTeamUsers } from '../../packages/team-admin/src/linear-source-people.js'
import { actorContextFor, externalOrgId, externalTeamId, json, rosterDeps, withUoaEnv } from './uoa-team-members-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
const team = { externalOrgId, externalTeamId }

dbTest('live team and organisation pages attach stable references without copied membership', async () => {
  await withUoaEnv(async () => {
    const prisma = new PrismaClient()
    const ids = [randomUUID(), randomUUID()]
    const subjects = ids.map(id => `ten-reference-${id}`)
    const identity = actorContextFor(['member']).actionContext.uoaIdentity
    try {
      await prisma.user.createMany({ data: ids.map((id, index) => ({ id, uoaSub: subjects[index]! })) })
      const deps = rosterDeps([], call => {
        const url = new URL(call.url)
        assert.ok(url.pathname === `/org/organisations/${externalOrgId}/members`
          || url.pathname === `/org/organisations/${externalOrgId}/teams/${externalTeamId}/members`)
        assert.equal(url.searchParams.get('cursor'), 'second-page')
        return json({ data: [{ subject: subjects[0], identity: { displayName: 'Current person' },
          orgRole: 'member', teamRole: 'member', status: 'ACTIVE' }],
        meta: { hasMore: true, nextCursor: 'third-page', prevCursor: 'first-page' }, permissions: { addMember: false } })
      })
      const query = { status: 'ACTIVE' as const, cursor: 'second-page', limit: 100 }
      for (const page of [
        await listTeamMembersWithLocalReferences(prisma, { team, identity, query }, deps),
        await listOrganisationMembersWithLocalReferences(prisma, { externalOrgId, identity, query }, deps),
      ]) {
        assert.equal(page.items.length, 1)
        assert.equal(page.items[0]?.userId, ids[0])
        assert.equal(page.items[0]?.displayName, 'Current person')
        assert.equal(page.meta.hasMore, true, 'a single page never pretends to be a complete roster')
        assert.equal(page.meta.nextCursor, 'third-page')
        assert.equal(page.permissions.addMember, false)
        assert.ok(page.items.every(member => member.userId !== ids[1]), 'an existing foreign subject cannot be joined')
      }
      assert.equal(await prisma.organizationMember.count({ where: { userId: { in: ids } } }), 0)
      assert.equal(await prisma.teamMember.count({ where: { userId: { in: ids } } }), 0)
      assert.deepEqual(await prisma.user.findMany({ where: { id: { in: ids } }, select: { email: true, displayName: true } }),
        [{ email: null, displayName: null }, { email: null, displayName: null }])

      const denied = rosterDeps([], () => json({ code: 'ACCESS_DENIED' }, 403))
      await assert.rejects(listTeamMembersWithLocalReferences(prisma, { team, identity }, denied), UoaRosterRejectedError)
      await assert.rejects(listOrganisationMembersWithLocalReferences(prisma, { externalOrgId, identity }, denied),
        UoaRosterRejectedError)
      const missing = await listTeamMembersWithLocalReferences(prisma, { team, identity },
        rosterDeps([], () => json({ data: [], meta: { hasMore: false } })))
      assert.deepEqual(missing.items, [], 'revoked roster subjects disappear despite retained local references')
      await assert.rejects(listTeamMembersWithLocalReferences(prisma, {
        team, identity: { ...identity!, organizationId: 'foreign-org' },
      }, rosterDeps([], () => assert.fail('foreign original custody must fail before egress'))), UoaRosterIdentityError)
    } finally {
      await prisma.user.deleteMany({ where: { id: { in: ids } } })
      await prisma.$disconnect()
    }
  })
})

dbTest('Linear source people preserve complete pagination and the original owner custody', async () => {
  await withUoaEnv(async () => {
    const prisma = new PrismaClient()
    const organizationId = randomUUID(), projectId = randomUUID(), teamId = randomUUID()
    const ids = [randomUUID(), randomUUID()]
    const identity = actorContextFor(['member']).actionContext.uoaIdentity!
    let incomplete = false
    try {
      await prisma.organization.create({ data: { id: organizationId, externalOrgId } })
      await prisma.project.create({ data: { id: projectId, organizationId, name: 'Source fixture' } })
      await prisma.team.create({ data: { id: teamId, projectId, externalOrgId, externalTeamId } })
      await prisma.user.createMany({ data: ids.map(id => ({ id, uoaSub: `ten-linear-${id}` })) })
      const deps = rosterDeps([], call => {
        const first = !new URL(call.url).searchParams.has('cursor')
        return json({ data: [{ subject: `ten-linear-${ids[first ? 0 : 1]}`, orgRole: 'member', status: 'ACTIVE' }],
          meta: { hasMore: first, nextCursor: first && !incomplete ? 'next' : null } })
      })
      const input = { organizationId, teamId, userId: ids[0]!, uoaIdentity: identity }
      assert.deepEqual([...(await readLinearSourceTeamUsers(prisma, input, deps))].sort(), [...ids].sort())
      incomplete = true
      await assert.rejects(readLinearSourceTeamUsers(prisma, input, deps), /UOA_AUTHORIZATION_UNAVAILABLE/)
      await assert.rejects(readLinearSourceTeamUsers(prisma, { ...input, uoaIdentity: undefined }, deps),
        /LINEAR_OWNER_ACCESS_REVOKED/)
    } finally {
      await prisma.team.deleteMany({ where: { id: teamId } })
      await prisma.project.deleteMany({ where: { id: projectId } })
      await prisma.organization.deleteMany({ where: { id: organizationId } })
      await prisma.user.deleteMany({ where: { id: { in: ids } } })
      await prisma.$disconnect()
    }
  })
})
