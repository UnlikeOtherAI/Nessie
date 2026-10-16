import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { Prisma, PrismaClient } from '@prisma/client'
import {
  viewerSatisfiesBasis, viewerSatisfiesBasisSql, type DisclosureViewer,
} from '../src/disclosure-predicate.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('SQL direct containment is equivalent to the canonical disclosure predicate', async (t) => {
  const prisma = new PrismaClient()
  const organization = await prisma.organization.create({ data: { name: `basis-sql-${randomUUID()}` } })
  t.after(async () => {
    await prisma.message.deleteMany({ where: { thread: { channel: { organizationId: organization.id } } } })
    await prisma.thread.deleteMany({ where: { channel: { organizationId: organization.id } } })
    await prisma.channel.deleteMany({ where: { organizationId: organization.id } })
    await prisma.team.deleteMany({ where: { project: { organizationId: organization.id } } })
    await prisma.project.deleteMany({ where: { organizationId: organization.id } })
    await prisma.organization.delete({ where: { id: organization.id } })
    await prisma.$disconnect()
  })
  const anchor = await prisma.project.create({ data: { organizationId: organization.id, name: 'Basis SQL' } })
  const team = await prisma.team.create({ data: { projectId: anchor.id, name: 'Basis SQL' } })
  const channel = await prisma.channel.create({ data: {
    organizationId: organization.id, teamId: team.id, projectId: anchor.id, label: 'Basis SQL', slug: 'basis-sql',
  } })
  const thread = await prisma.thread.create({ data: { channelId: channel.id } })
  const user = { scopeType: 'user', scopeId: randomUUID() }
  const project = { scopeType: 'project', scopeId: randomUUID() }
  const other = { scopeType: 'user', scopeId: randomUUID() }
  const bases = [[], [user], [project], [user, project], [other], [user, other]]
  const messages = await Promise.all(bases.map((basisScopes) => prisma.message.create({ data: {
    threadId: thread.id, role: 'user', content: 'No aggregate reads this body',
    basisScopes: { create: basisScopes.map((scope) => ({ ...scope, organizationId: organization.id })) },
  } })))
  const viewers: DisclosureViewer[] = [
    { kind: 'denied' }, { kind: 'autonomous' },
    { kind: 'user', userId: user.scopeId, scopes: [] },
    { kind: 'user', userId: user.scopeId, scopes: [user] },
    { kind: 'user', userId: user.scopeId, scopes: [user, project] },
    { kind: 'agent', agentId: randomUUID(), scopes: [project] },
  ]
  for (const viewer of viewers) {
    const rows = await prisma.$queryRaw<Array<{ id: string; readable: boolean }>>(Prisma.sql`
      SELECT m.id, ${viewerSatisfiesBasisSql(viewer, Prisma.sql`m.id`)} AS readable
      FROM messages m WHERE m.thread_id = ${thread.id}::uuid
    `)
    const observed = new Map(rows.map((row) => [row.id, row.readable]))
    for (const [index, message] of messages.entries()) {
      assert.equal(observed.get(message.id), viewerSatisfiesBasis(bases[index]!, viewer), `${viewer.kind}/${index}`)
    }
  }
})
