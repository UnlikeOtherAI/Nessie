import assert from 'node:assert/strict'
import test from 'node:test'
import {
  computeMigrationChecksum,
  reconcileSquashedBaseline,
  resolveDefaultDatabaseUrl,
} from '../api/scripts/migrate-deploy.mjs'

const SQUASH_MANIFEST = {
  baselineMigration: '20261208140000_squashed_baseline',
  squashedThrough: '20261208010000_dev_thread_pause_delivery',
  squashedCount: 3,
}

function makeFakeClient({ hasTable = true, rows = [] } = {}) {
  const queries = []
  let activeRows = [...rows]
  const client = {
    queries,
    getRows: () => activeRows,
    async query(sql, params = []) {
      queries.push({ sql, params })
      if (sql.includes("to_regclass('public._prisma_migrations')")) {
        return { rows: [{ exists: hasTable }] }
      }
      if (sql.startsWith('BEGIN') || sql.startsWith('COMMIT') || sql.startsWith('ROLLBACK')) {
        return { rows: [] }
      }
      if (sql.includes('pg_advisory_xact_lock')) {
        return { rows: [{ pg_advisory_xact_lock: '' }] }
      }
      if (sql.startsWith('SELECT id, migration_name')) {
        return { rows: activeRows }
      }
      if (sql === 'DELETE FROM public._prisma_migrations') {
        activeRows = []
        return { rows: [] }
      }
      if (sql.startsWith('INSERT INTO public._prisma_migrations')) {
        activeRows.push({
          id: params[0],
          checksum: params[1],
          migration_name: params[2],
          finished_at: 'now()',
          rolled_back_at: null,
        })
        return { rows: [] }
      }
      throw new Error(`Unexpected SQL: ${sql}`)
    },
  }
  return client
}

test('computeMigrationChecksum and resolveDefaultDatabaseUrl match Prisma expectations', () => {
  assert.equal(
    computeMigrationChecksum(Buffer.from('CREATE TABLE "a" ("id" TEXT);\n', 'utf8')),
    '535c5de0ae784e1aa7af182fa75d22ba79d6be36b7320618b7b7c5ba8d6054d0',
  )
  assert.equal(resolveDefaultDatabaseUrl({ DATABASE_URL: 'postgresql://u:p@db:5432/x' }), 'postgresql://u:p@db:5432/x')
  assert.equal(resolveDefaultDatabaseUrl({ PGUSER: 'ondre' }), 'postgresql://ondre@localhost:5432/nessie')
})

test('reconcileSquashedBaseline skips fresh and already-baselined databases', async () => {
  const noTable = makeFakeClient({ hasTable: false })
  assert.deepEqual(
    await reconcileSquashedBaseline({ client: noTable, squashManifest: SQUASH_MANIFEST, baselineChecksum: 'abc' }),
    { action: 'fresh_no_table' },
  )

  const empty = makeFakeClient({ hasTable: true, rows: [] })
  assert.deepEqual(
    await reconcileSquashedBaseline({ client: empty, squashManifest: SQUASH_MANIFEST, baselineChecksum: 'abc' }),
    { action: 'fresh_empty_table' },
  )

  const baselined = makeFakeClient({
    hasTable: true,
    rows: [
      { id: '1', migration_name: SQUASH_MANIFEST.baselineMigration, finished_at: '2026-12-08', rolled_back_at: null },
    ],
  })
  assert.deepEqual(
    await reconcileSquashedBaseline({ client: baselined, squashManifest: SQUASH_MANIFEST, baselineChecksum: 'abc' }),
    { action: 'already_baselined' },
  )
  assert.equal(baselined.queries.some((q) => q.sql.includes('DELETE')), false)
})

test('reconcileSquashedBaseline collapses clean pre-squash history into 1 baseline row', async () => {
  const rows = [
    { id: '1', migration_name: '20260408000223_phase1_step1_init', finished_at: '2026-04-08', rolled_back_at: null },
    { id: '2', migration_name: '20260613100000_channel_project_slugs', finished_at: null, rolled_back_at: '2026-06-13' },
    { id: '3', migration_name: '20260613100000_channel_project_slugs', finished_at: '2026-06-14', rolled_back_at: null },
    { id: '4', migration_name: '20261208010000_dev_thread_pause_delivery', finished_at: '2026-12-08', rolled_back_at: null },
  ]
  const client = makeFakeClient({ hasTable: true, rows })
  const logs = []
  const result = await reconcileSquashedBaseline({
    client,
    squashManifest: SQUASH_MANIFEST,
    baselineChecksum: 'deadbeef'.repeat(8),
    log: (msg) => logs.push(msg),
  })
  assert.deepEqual(result, {
    action: 'collapsed',
    deletedRows: 4,
    baselineMigration: SQUASH_MANIFEST.baselineMigration,
  })
  assert.equal(client.getRows().length, 1)
  assert.equal(client.getRows()[0].migration_name, SQUASH_MANIFEST.baselineMigration)
  assert.equal(client.getRows()[0].checksum, 'deadbeef'.repeat(8))
  assert.match(logs[0], /collapsed 4 pre-squash _prisma_migrations row\(s\) into 1 baseline row/)
})

test('reconcileSquashedBaseline fails closed on incomplete or unexpected history and preserves unfinished rows', async () => {
  const unfinished = makeFakeClient({
    hasTable: true,
    rows: [
      { id: '1', migration_name: '20260408000223_phase1_step1_init', finished_at: null, rolled_back_at: null },
    ],
  })
  assert.deepEqual(
    await reconcileSquashedBaseline({ client: unfinished, squashManifest: SQUASH_MANIFEST, baselineChecksum: 'abc' }),
    { action: 'has_unfinished' },
  )
  assert.equal(unfinished.queries.some((q) => q.sql.includes('DELETE')), false)

  const partial = makeFakeClient({
    hasTable: true,
    rows: [
      { id: '1', migration_name: '20260408000223_phase1_step1_init', finished_at: '2026-04-08', rolled_back_at: null },
    ],
  })
  await assert.rejects(
    reconcileSquashedBaseline({ client: partial, squashManifest: SQUASH_MANIFEST, baselineChecksum: 'abc' }),
    /Cannot auto-collapse _prisma_migrations: found 1\/3 applied pre-squash migrations/,
  )
  assert.equal(partial.getRows().length, 1)

  const unexpectedFuture = makeFakeClient({
    hasTable: true,
    rows: [
      { id: '1', migration_name: '20261209000000_later', finished_at: '2026-12-09', rolled_back_at: null },
    ],
  })
  await assert.rejects(
    reconcileSquashedBaseline({ client: unexpectedFuture, squashManifest: SQUASH_MANIFEST, baselineChecksum: 'abc' }),
    /unexpected post-squash migration/,
  )
})
