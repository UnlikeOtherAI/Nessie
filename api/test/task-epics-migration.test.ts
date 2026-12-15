import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { Prisma, PrismaClient } from '@prisma/client'

/**
 * `20260929170000_task_epics` (docs/plans/2026-09-29-epics-and-ticket-types/
 * data-model.md → §3.2). Before epics, `parent_task_id` held spawn-era links
 * nothing rendered; an epic needs every link to be one its writer made, so
 * the migration clears them — except on an archived board, whose snapshot no
 * write may touch and whose links nothing reads.
 *
 * The database the suite runs on applied the migration already, so its one
 * data statement runs again here, narrowed to this seed's organisation so it
 * cannot clear a link another suite is writing beside it.
 */
const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

const migrationSql = readFileSync(resolve(
  dirname(fileURLToPath(import.meta.url)),
  '../prisma/historical-test-fixtures/20260929170000_task_epics/migration.sql',
), 'utf8')

/** The migration's `UPDATE`, exactly as written, with one extra condition. */
const clearLinksFor = (organizationId: string): Prisma.Sql => {
  const statement = migrationSql.split(';').map((part) => part.trim()).find((part) => /^UPDATE "tasks"/m.test(
    part.split('\n').filter((line) => !line.trim().startsWith('--')).join('\n').trim(),
  ))
  assert.ok(statement, 'the migration clears links with one UPDATE')
  const sql = statement.split('\n').filter((line) => !line.trim().startsWith('--')).join('\n').trim()
  return Prisma.sql`${Prisma.raw(sql)} AND "tasks"."organization_id" = ${organizationId}::uuid`
}

runDatabaseTest('the migration clears links from before epics, keeps an archived board\'s, and adds its CHECK and index', async (t) => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const organization = await prisma.organization.create({ data: { name: `epics-migration-${suffix}` } })
  t.after(async () => {
    await prisma.organization.deleteMany({ where: { id: organization.id } })
    await prisma.$disconnect()
  })
  const project = await prisma.project.create({ data: { name: `epics-${suffix}`, organizationId: organization.id } })
  const board = (name: string, isDefault: boolean, position: number) => prisma.board.create({
    data: { projectId: project.id, organizationId: organization.id, name, isDefault, position },
    select: { id: true },
  })
  const [live, frozen] = [await board('Board', true, 0), await board('Old', false, 1)]
  const task = (title: string, extra: { boardId?: string; parentTaskId?: string } = {}) => prisma.task.create({
    data: { organizationId: organization.id, projectId: project.id, title, status: 'inbox', ...extra },
    select: { id: true },
  })
  // A spawn-era parent is any task, on any board, or on none.
  const spawner = await task('Spawner')
  const projectless = await prisma.task.create({
    data: { organizationId: organization.id, title: 'Run task', status: 'inbox', parentTaskId: spawner.id },
    select: { id: true },
  })
  const implicit = await task('Default board, by null', { parentTaskId: spawner.id })
  const explicit = await task('Default board, by id', { boardId: live.id, parentTaskId: spawner.id })
  const archived = await task('On the archived board', { boardId: frozen.id, parentTaskId: spawner.id })
  await prisma.board.update({ where: { id: frozen.id }, data: { archivedAt: new Date() } })

  await prisma.$executeRaw(clearLinksFor(organization.id))

  const parentOf = async (id: string) =>
    (await prisma.task.findUniqueOrThrow({ where: { id }, select: { parentTaskId: true } })).parentTaskId
  assert.deepEqual(
    [await parentOf(projectless.id), await parentOf(implicit.id), await parentOf(explicit.id)],
    [null, null, null],
  )
  assert.equal(await parentOf(archived.id), spawner.id, 'an archived board\'s snapshot is not written')

  const [check] = await prisma.$queryRaw<{ definition: string }[]>(Prisma.sql`
    SELECT pg_get_constraintdef(oid) AS definition FROM pg_constraint WHERE conname = 'tasks_parent_not_self'
  `)
  assert.match(check?.definition ?? '', /parent_task_id IS NULL\) OR \(parent_task_id <> id/)
  // Sibling ordering extends the original index, retaining the parent lookup prefix.
  const [index] = await prisma.$queryRaw<{ definition: string }[]>(Prisma.sql`
    SELECT indexdef AS definition FROM pg_indexes
    WHERE tablename = 'tasks' AND indexname = 'tasks_parent_task_id_parent_position_id_idx'
  `)
  assert.match(index?.definition ?? '', /\(parent_task_id, parent_position, id\)/)
  await assert.rejects(
    prisma.task.update({ where: { id: spawner.id }, data: { parentTaskId: spawner.id } }),
    /tasks_parent_not_self/,
  )
})
