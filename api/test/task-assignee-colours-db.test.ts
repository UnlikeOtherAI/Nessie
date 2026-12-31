import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import { PrismaClient } from '@prisma/client'
import { withUoaEnv } from './uoa-auth.fixture.js'
import { createUoaIdentityDirectory } from '../src/services/uoa-identity-directory.js'
import { createLivePersonDisplayResolver, type UoaRosterDeps } from '@nessie/team-admin'
import { writeScopedSetting } from '@nessie/runtime'
import { PERSON_COLOUR_SETTING_KEY, type AuthorizedActionContext } from '@nessie/schemas'

import { registerTaskRoutes } from '../src/routes/tasks.js'
import type { RouteDeps } from '../src/routes/types.js'

/**
 * The people a ticket can be for (`GET /api/v1/tasks/assignees`) carry each
 * person's own colour, null for none, so a surface that shows them side by
 * side (the family's Lists) draws them as the Calendar does.
 * docs/standards/person-settings.md → "Who sees the colour".
 */

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('the assignee list gives each person the colour they chose, and null for none or a broken row', async () => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const org = await prisma.organization.create({ data: { name: `assignee-colours-${suffix}` } })
  const other = await prisma.organization.create({ data: { name: `assignee-colours-other-${suffix}` } })
  const names = ['mum', 'dad', 'tom'] as const
  const users = Object.fromEntries(await Promise.all(names.map(async (name) => [name,
    await prisma.user.create({ data: { displayName: `${name} ${suffix}`, email: `${name}-${suffix}@test.local` } })] as const)))
  const id = (name: (typeof names)[number]) => users[name]!.id
  try {
    for (const name of names) {
      await prisma.organizationMember.create({ data: { organizationId: org.id, userId: id(name), role: name === 'mum' ? 'owner' : 'member' } })
    }
    const colour = (organizationId: string, name: (typeof names)[number], value: string) => writeScopedSetting(prisma, {
      organizationId, scope: 'user', userId: id(name), key: PERSON_COLOUR_SETTING_KEY,
      value, locked: false, updatedByUserId: id(name),
    })
    await colour(org.id, 'mum', 'violet')
    await colour(org.id, 'tom', 'green')
    // A colour Dad chose in another organisation is not his colour here.
    await prisma.organizationMember.create({ data: { organizationId: other.id, userId: id('dad'), role: 'member' } })
    await colour(other.id, 'dad', 'orange')

    const project = await prisma.project.create({ data: { organizationId: org.id, name: 'Selected team' } })
    const team = await prisma.team.create({ data: { projectId: project.id, name: 'Family',
      members: { create: names.map(name => ({ userId: id(name) })) } } })
    const actor: AuthorizedActionContext = {
      actor: { actorType: 'user', actorId: id('mum'), roles: ['owner'] },
      tenant: { organizationId: org.id, projectId: null, teamId: team.id },
      actionContext: { requestId: 'assignee-colours' },
    }
    const app = Fastify({ logger: false })
    registerTaskRoutes(app, { prisma, requireActorContext: () => actor, requireUserActor: () => true } as unknown as RouteDeps)
    const read = async () => {
      const response = await app.inject({ method: 'GET', url: '/api/v1/tasks/assignees' })
      assert.equal(response.statusCode, 200)
      const rows = (response.json() as { data: { id: string; colour: string | null }[] }).data
      return new Map(rows.map((row) => [row.id, row.colour]))
    }
    try {
      const colours = await read()
      assert.deepEqual([id('mum'), id('dad'), id('tom')].map((userId) => colours.get(userId)), ['violet', null, 'green'])

      // A stored colour that does not parse is no colour, and the list still answers.
      await prisma.scopedSetting.updateMany({ where: { organizationId: org.id, userId: id('tom'), key: PERSON_COLOUR_SETTING_KEY },
        data: { value: 'magenta' } })
      assert.equal((await read()).get(id('tom')), null)
      await prisma.teamMember.deleteMany({ where: { teamId: team.id, userId: id('tom') } })
      assert.equal((await read()).has(id('tom')), false)
    } finally {
      await app.close()
    }
  } finally {
    await prisma.organization.deleteMany({ where: { id: { in: [org.id, other.id] } } })
    await prisma.user.deleteMany({ where: { id: { in: Object.values(users).map((user) => user!.id) } } })
    await prisma.$disconnect()
  }
})

dbTest('selected UOA teammates can be assigned after the directory cutover and disappear on revocation', async () =>
  withUoaEnv(async () => {
    const prisma = new PrismaClient()
    const app = Fastify()
    const externalOrgId = randomUUID(), externalTeamId = randomUUID(), subject = randomUUID()
    const recipientSubject = randomUUID()
    const org = await prisma.organization.create({ data: { externalOrgId } })
    const user = await prisma.user.create({ data: { uoaSub: subject } })
    try {
      const project = await prisma.project.create({ data: { organizationId: org.id, name: 'Tickets' } })
      const team = await prisma.team.create({ data: { projectId: project.id, externalOrgId, externalTeamId } })
      await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
      let active = true
      const roster: UoaRosterDeps = {
        assuranceResolver: async () => 'synthetic-proof',
        resolveHost: async () => ['93.184.216.34'],
        fetchImpl: async url => {
          assert.equal(url.pathname, `/org/organisations/${externalOrgId}/teams/${externalTeamId}/members`)
          const asked = url.searchParams.get('subject_ids')?.split(',')
          return Response.json({ data: [
            { subject, displayName: 'Requester', orgRole: 'member', status: 'ACTIVE' },
            ...(active ? [{ subject: recipientSubject, displayName: 'Teammate', orgRole: 'member', status: 'ACTIVE' }] : []),
          ].filter((person) => !asked || asked.includes(person.subject)) })
        },
      }
      const actor: AuthorizedActionContext = {
        actor: { actorType: 'user', actorId: user.id, roles: ['member'] },
        tenant: { organizationId: org.id, teamId: team.id, projectId: project.id },
        actionContext: { requestId: randomUUID(), uoaIdentity: { organizationId: externalOrgId,
          teamId: externalTeamId, subject, tokenVersion: 1, assuranceCredentialId: randomUUID() } },
      }
      registerTaskRoutes(app, { prisma, uoaIdentityDirectory: createUoaIdentityDirectory({ rosterDeps: roster }),
        requireActorContext: () => actor, requireUserActor: () => true,
        taskVisibilityFor: async () => ({ accessibleProjectIds: [project.id], teamId: team.id, actorUserId: user.id }),
        listAccessibleProjectIds: async () => [project.id],
        isProjectAccessibleToActor: async (_: unknown, projectId: string) => projectId === project.id,
        personDisplays: createLivePersonDisplayResolver(roster),
        realtimeHub: { publishWs: async () => ({}) } } as unknown as RouteDeps, roster)
      const people = await app.inject({ method: 'GET', url: '/api/v1/tasks/assignees' })
      assert.equal(people.statusCode, 200, people.body)
      const recipient = people.json().data.find((person: { displayName: string | null }) => person.displayName === 'Teammate')
      assert.ok(recipient)
      assert.deepEqual(await prisma.user.findUnique({ where: { id: recipient.id },
        select: { uoaSub: true, displayName: true, email: true } }),
      { uoaSub: recipientSubject, displayName: null, email: null })
      const created = await app.inject({ method: 'POST', url: '/api/v1/tasks', payload: {
        title: 'Assigned at creation', projectId: project.id, assigneeUserId: recipient.id } })
      assert.equal(created.statusCode, 201, created.body)
      const url = `/api/v1/tasks/${created.json().data.id}/assign`
      for (const assigneeUserId of [null, recipient.id]) {
        const saved = await app.inject({ method: 'POST', url, payload: { assigneeUserId } })
        assert.equal(saved.statusCode, 200, saved.body)
        assert.equal(saved.json().data.assigneeUserId, assigneeUserId)
      }
      active = false
      const refused = await app.inject({ method: 'POST', url, payload: { assigneeUserId: recipient.id } })
      assert.equal(refused.statusCode, 400)
      assert.equal(refused.json().error.code, 'ASSIGNEE_NOT_MEMBER')
      assert.equal(await prisma.organizationMember.count({ where: { organizationId: org.id } }), 0)
    } finally {
      await app.close()
      await prisma.project.updateMany({ where: { organizationId: org.id }, data: { teamId: null } })
      await prisma.organization.delete({ where: { id: org.id } })
      await prisma.user.deleteMany({ where: { uoaSub: { in: [subject, recipientSubject] } } })
      await prisma.$disconnect()
    }
  }))
