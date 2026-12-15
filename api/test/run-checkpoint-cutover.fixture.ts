import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { Prisma, type PrismaClient } from '@prisma/client'

/** Run the shipped upgrade on just these fixture rows, even in a shared migrated database. */
export const migrateBaseCheckpoints = async (prisma: PrismaClient, ids: string[]) => {
  const sql = await readFile(new URL(
    '../prisma/historical-test-fixtures/20261122131959_pre_investigation_checkpoint_sources/migration.sql', import.meta.url,
  ), 'utf8')
  await prisma.$transaction(async tx => {
    await tx.$executeRaw`CREATE TEMP TABLE run_checkpoints ON COMMIT DROP AS
      SELECT * FROM run_checkpoints WHERE id::text IN (${Prisma.join(ids)})`
    await tx.$executeRaw`CREATE TEMP TABLE tasks ON COMMIT DROP AS
      SELECT id, run_id FROM tasks WHERE id IN (SELECT task_id FROM pg_temp.run_checkpoints)`
    await tx.$executeRaw`CREATE TEMP TABLE task_events ON COMMIT DROP AS
      SELECT task_id, event_type, payload FROM task_events WHERE task_id IN (SELECT id FROM pg_temp.tasks)`
    await tx.$executeRaw`SET LOCAL search_path TO pg_temp`
    const upgraded = () => tx.$queryRaw<{ id: string; sources: Prisma.InputJsonValue }[]>`
      SELECT id, sources FROM run_checkpoints WHERE jsonb_typeof(sources) = 'object'`

    // A database that has already admitted Investigate questions has no trustworthy cutover.
    await tx.$executeRaw`CREATE TEMP TABLE message_reference_lists (message_id uuid) ON COMMIT DROP`
    await tx.$executeRawUnsafe(sql)
    assert.deepEqual(await upgraded(), [])
    await tx.$executeRaw`DROP TABLE pg_temp.message_reference_lists`

    // The base event also has to attest this generation of the saved note.
    await tx.$executeRaw`UPDATE run_checkpoints SET generation = generation + 1`
    await tx.$executeRawUnsafe(sql)
    assert.deepEqual(await upgraded(), [])
    await tx.$executeRaw`UPDATE run_checkpoints SET generation = generation - 1`
    await tx.$executeRawUnsafe(sql)
    const rows = await upgraded()
    assert.deepEqual(rows.map(row => row.id).sort(), [...ids].sort())
    for (const row of rows) {
      await tx.runCheckpoint.update({ where: { id: row.id }, data: { sources: row.sources } })
    }
  })
}
