/** Source-contract negatives on one owned historical Task; every mutation rolls back. */
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { type Client } from 'pg'
import { parseHistoricalSnapshotRow, type OfflineRegistry } from '../../scripts/lineage/snapshot.js'
import { type HistoricalSeed } from './historical-upgrade-seed.js'

const locator = (id: string): string => `tasks:${createHash('sha256').update(JSON.stringify([id])).digest('hex')}`
const producer = '20260906110000_task_field_definitions'

export const assertOriginalEmptyTaskSource = async (client: Client, batchId: string,
  registry: OfflineRegistry, seed: HistoricalSeed): Promise<void> => {
  assert.equal(seed.tasks.default, seed.archivedTaskId)
  const original = (await client.query(`SELECT field_values,owner_user_id,project_id,board_id
    FROM public.tasks WHERE id=$1`, [seed.archivedTaskId])).rows[0]
  assert.deepEqual(original, { field_values: {}, owner_user_id: seed.userId,
    project_id: seed.projects.A, board_id: seed.archivedBoardId })
  const read = async () => {
    const result = await client.query<{ row: unknown }>(
      'SELECT v AS row FROM security.offline_snapshot_tasks($1,NULL,256,$2) v',
      [batchId, locator(seed.archivedTaskId)])
    assert.equal(result.rowCount, 1)
    return parseHistoricalSnapshotRow(result.rows[0]!.row, registry)
  }
  assert.deepEqual((await read()).refusals, [])
  // Default JSON contributes no root, person or Team authority. Those still
  // come from the exact original native parent graph and reviewed row revision.
  assert.equal((await read()).teamId, null)
  assert.equal((await read()).privateUserId, null)
  const refused = async (mutate: () => Promise<unknown>, registryMismatch = false) => {
    await client.query('BEGIN')
    try {
      await mutate()
      if (registryMismatch) await assert.rejects(read(), { code: '42501' })
      else assert.deepEqual((await read()).refusals, ['SOURCE_PROVENANCE_UNPROVEN'])
    } finally { await client.query('ROLLBACK') }
    assert.deepEqual((await read()).refusals, [])
  }
  await refused(() => client.query(`UPDATE public._prisma_migrations SET checksum=repeat('0',64)
    WHERE migration_name=$1`, [producer]))
  await refused(() => client.query(`UPDATE public._prisma_migrations SET finished_at=NULL
    WHERE migration_name=$1`, [producer]))
  await refused(() => client.query(`UPDATE public._prisma_migrations SET rolled_back_at=clock_timestamp()
    WHERE migration_name=$1`, [producer]))
  await refused(() => client.query(`INSERT INTO public._prisma_migrations(id,checksum,migration_name,finished_at)
    SELECT $1,checksum,migration_name,finished_at FROM public._prisma_migrations WHERE migration_name=$2`,
  [randomUUID(), producer]))
  await refused(() => client.query('ALTER TABLE public.tasks ALTER COLUMN field_values DROP NOT NULL'))
  await refused(() => client.query("ALTER TABLE public.tasks ALTER COLUMN field_values SET DEFAULT '{\"unproved\":null}'::jsonb"))
  await refused(() => client.query('ALTER TABLE public.tasks ALTER COLUMN field_values DROP DEFAULT'))
  await client.query('BEGIN')
  try {
    await client.query('ALTER TABLE public.tasks ALTER COLUMN field_values DROP DEFAULT')
    // The original JSONB index itself refuses this incompatible type before
    // the snapshot can run. Preserve that native guard; never drop the index.
    await assert.rejects(client.query(
      'ALTER TABLE public.tasks ALTER COLUMN field_values TYPE json USING field_values::json'), { code: '42804' })
  } finally { await client.query('ROLLBACK') }
  assert.equal((await client.query(`SELECT atttypid::regtype::text AS type FROM pg_attribute
    WHERE attrelid='public.tasks'::regclass AND attname='field_values'`)).rows[0]?.type, 'jsonb')
  assert.deepEqual((await read()).refusals, [])
  await refused(() => client.query(`UPDATE security.offline_activation_batches SET registry_digest=repeat('0',64)
    WHERE id=$1`, [batchId]), true)
  assert.deepEqual((await client.query(`SELECT field_values,owner_user_id,project_id,board_id
    FROM public.tasks WHERE id=$1`, [seed.archivedTaskId])).rows[0], original)
}
