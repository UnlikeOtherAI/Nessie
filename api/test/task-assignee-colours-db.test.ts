import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import { PrismaClient } from '@prisma/client'
import { writeScopedSetting } from '@nessie/runtime'
import { PERSON_COLOUR_SETTING_KEY, type AuthorizedActionContext } from '@nessie/schemas'

import { registerTaskRoutes } from '../src/routes/tasks.js'
import type { RouteDeps } from '../src/routes/types.js'

/**
 * The people a ticket can be for (`GET /api/tasks/assignees`) carry each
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

    const actor: AuthorizedActionContext = {
      actor: { actorType: 'user', actorId: id('mum'), roles: ['owner'] },
      tenant: { organizationId: org.id, projectId: null, teamId: null },
      actionContext: { requestId: 'assignee-colours' },
    }
    const app = Fastify({ logger: false })
    registerTaskRoutes(app, { prisma, requireActorContext: () => actor, requireUserActor: () => true } as unknown as RouteDeps)
    const read = async () => {
      const response = await app.inject({ method: 'GET', url: '/api/tasks/assignees' })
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
    } finally {
      await app.close()
    }
  } finally {
    await prisma.organization.deleteMany({ where: { id: { in: [org.id, other.id] } } })
    await prisma.user.deleteMany({ where: { id: { in: Object.values(users).map((user) => user!.id) } } })
    await prisma.$disconnect()
  }
})
