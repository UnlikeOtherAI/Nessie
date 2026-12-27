import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import { Prisma, PrismaClient } from '@prisma/client'

import { searchProjectTasks } from '../src/index.js'
import { seedTaskActivity } from './task-activity-db-fixture.js'

/**
 * Ticket numbers (docs/standards/ticket-numbers-and-dependencies.md →
 * "Numbers and keys"): the database hands them out, whichever process writes.
 */
const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

const migrationSql = readFileSync(new URL(
  '../../../api/prisma/migrations/20261222120000_ticket_numbers_and_dependencies/migration.sql', import.meta.url), 'utf8')

const setup = async (t: { after: (fn: () => Promise<void>) => void }) => {
  const prisma = new PrismaClient()
  const s = await seedTaskActivity(prisma)
  t.after(async () => {
    await s.cleanup()
    await prisma.$disconnect()
  })
  const ticket = (projectId: string | null, data: Partial<Prisma.TaskUncheckedCreateInput> = {}, client = prisma) =>
    client.task.create({
      data: { organizationId: s.organizationId, projectId, title: 'Ticket', status: 'inbox', ...data },
      select: { id: true, number: true },
    })
  return { prisma, s, ticket }
}

runDatabaseTest('tickets made at once on several connections get every number once', async (t) => {
  const { prisma, s, ticket } = await setup(t)
  const clients = [new PrismaClient(), new PrismaClient(), new PrismaClient()]
  t.after(async () => { await Promise.all(clients.map((client) => client.$disconnect())) })
  const made = await Promise.all(Array.from({ length: 24 }, (_, index) =>
    ticket(s.projectId, {}, clients[index % clients.length])))
  // The seed holds 1 and 2.
  assert.deepEqual(made.map((task) => task.number).sort((a, b) => a! - b!),
    Array.from({ length: 24 }, (_, index) => index + 3))
  assert.equal((await ticket(s.otherProjectId)).number, 1, 'each project counts on its own')
  const rows = await prisma.task.findMany({ where: { projectId: s.projectId }, select: { number: true } })
  assert.equal(new Set(rows.map((row) => row.number)).size, rows.length)
})

runDatabaseTest('a deleted ticket’s number is not used again, and no writer chooses one', async (t) => {
  const { prisma, s, ticket } = await setup(t)
  const last = await ticket(s.projectId, { number: 900 })
  assert.equal(last.number, 3)
  await prisma.task.delete({ where: { id: last.id } })
  const next = await ticket(s.projectId)
  assert.equal(next.number, 4)
  await prisma.task.update({ where: { id: next.id }, data: { number: 1, title: 'Renamed' } })
  assert.equal((await prisma.task.findUniqueOrThrow({ where: { id: next.id } })).number, 4)
})

runDatabaseTest('a ticket that changes project takes that project’s next number and keeps its id', async (t) => {
  const { prisma, s, ticket } = await setup(t)
  await ticket(s.otherProjectId)
  const moved = await prisma.task.update({
    where: { id: s.nativeTaskId }, data: { projectId: s.otherProjectId, boardId: null }, select: { id: true, number: true },
  })
  assert.deepEqual(moved, { id: s.nativeTaskId, number: 2 })
  assert.equal((await ticket(null)).number, null, 'no project, no number')
})

runDatabaseTest('the backfill numbers each project’s tickets by when they were made, then by id', async (t) => {
  const { prisma, s, ticket } = await setup(t)
  const at = (day: number) => new Date(Date.UTC(2020, 0, day))
  const third = await ticket(s.projectId, { createdAt: at(3) })
  const first = await ticket(s.projectId, { createdAt: at(1) })
  const tie = [await ticket(s.projectId, { createdAt: at(2) }), await ticket(s.projectId, { createdAt: at(2) })]
    .map((task) => task.id).sort()
  const elsewhere = await ticket(s.otherProjectId, { createdAt: at(2) })
  const unassigned = await ticket(null)
  const statement = /UPDATE tasks t SET number = ranked\.number FROM \([\s\S]*?\) ranked WHERE ranked\.id = t\.id/u
    .exec(migrationSql)?.[0]
  assert.ok(statement, 'the migration numbers tickets with one UPDATE')
  const numbers = await prisma.$transaction(async (tx) => {
    // Reproduce the pre-trigger table for this transaction. The migration's
    // unqualified references resolve to this session's copy of the fixture.
    await tx.$executeRaw`CREATE TEMP TABLE tasks ON COMMIT DROP AS
      SELECT id, project_id, created_at, NULL::integer AS number FROM tasks
      WHERE organization_id = ${s.organizationId}::uuid`
    await tx.$executeRaw`SET LOCAL search_path = pg_temp`
    await tx.$executeRaw(Prisma.sql`${Prisma.raw(statement)}`)
    const rows = await tx.$queryRaw<Array<{ id: string; number: number | null }>>`SELECT id, number FROM pg_temp.tasks`
    return new Map(rows.map((task) => [task.id, task.number]))
  }, { timeout: 30_000 })
  assert.deepEqual([first.id, ...tie, third.id].map((id) => numbers.get(id)), [1, 2, 3, 4])
  assert.equal(numbers.get(elsewhere.id), 1)
  assert.equal(numbers.get(unassigned.id), null)
})

runDatabaseTest('a ticket is found by its key, its number or its title, inside the projects searched', async (t) => {
  const { prisma, s, ticket } = await setup(t)
  await prisma.project.update({ where: { id: s.projectId }, data: { abbreviation: 'erp' } })
  const wanted = await ticket(s.projectId, { title: 'Zaplatit fakturu' })
  const sameNumber = [await ticket(s.otherProjectId), await ticket(s.otherProjectId), await ticket(s.otherProjectId)][2]!
  assert.equal(sameNumber.number, wanted.number)
  const find = async (text: string, projectIds = [s.projectId, s.otherProjectId]) =>
    (await searchProjectTasks(prisma, s.organizationId, { text }, { isReadable: async () => true, projectIds }))
      .data.map((task) => task.id)
  assert.deepEqual(await find('ERP-3'), [wanted.id])
  assert.deepEqual(await find('erp-3'), [wanted.id])
  assert.deepEqual((await find('3')).sort(), [wanted.id, sameNumber.id].sort())
  assert.deepEqual(await find('#3', [s.projectId]), [wanted.id])
  assert.deepEqual(await find('fakturu'), [wanted.id])
  assert.deepEqual(await find('ERP-3', [s.otherProjectId]), [], 'a key outside the reader’s projects finds nothing')
  // A new abbreviation renames the key at once.
  await prisma.project.update({ where: { id: s.projectId }, data: { abbreviation: 'FIN' } })
  assert.deepEqual(await find('FIN-3'), [wanted.id])
  assert.deepEqual(await find('ERP-3'), [])
})
