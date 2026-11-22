import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { PrismaClient } from '@prisma/client'
import { runDatabaseTest } from './support.js'

runDatabaseTest('only pre-selection working views, archives and inline snapshots receive cutover provenance', async () => {
  const migration = await readFile(new URL(
    '../../../api/prisma/migrations/20261122131800_context_investigation_receipts/migration.sql', import.meta.url), 'utf8')
  const db = new PrismaClient()
  try {
    await db.$transaction(async tx => {
      await tx.$executeRaw`SET LOCAL search_path TO pg_temp`
      await tx.$executeRaw`CREATE TEMP TABLE runs (context_view jsonb) ON COMMIT DROP`
      await tx.$executeRaw`CREATE TEMP TABLE run_worker_contexts (
        view jsonb, view_bytes integer, crash_archive bytea, crash_state jsonb, crash_bytes integer) ON COMMIT DROP`
      await tx.$executeRaw`CREATE TEMP TABLE run_context_evidence (sources jsonb, metadata_bytes integer) ON COMMIT DROP`
      const seed = async () => {
        await tx.$executeRaw`INSERT INTO runs VALUES ('{"manifest":{"revision":3}}')`
        await tx.$executeRaw`INSERT INTO run_worker_contexts VALUES ('{"manifest":{"revision":3}}', 27,
          decode('616263','hex'), NULL, 3), (NULL, 0, NULL, '{"messages":[]}', 15)`
        await tx.$executeRaw`INSERT INTO run_context_evidence VALUES ('[]', 2)`
      }
      await seed()
      await tx.$executeRawUnsafe(migration)
      const [cutover] = await tx.$queryRaw<{ root: unknown; worker: unknown; sealed: unknown; plain: unknown;
        evidence: unknown }[]>`SELECT (SELECT context_view -> 'investigations' FROM runs) AS root,
        (SELECT view -> 'investigations' FROM run_worker_contexts WHERE crash_archive IS NOT NULL) AS worker,
        (SELECT crash_state FROM run_worker_contexts WHERE crash_archive IS NOT NULL) AS sealed,
        (SELECT crash_state FROM run_worker_contexts WHERE crash_archive IS NULL) AS plain,
        (SELECT sources FROM run_context_evidence) AS evidence`
      const index = { revision: 3, receipts: [], inherited: [], blocks: {} }
      assert.deepEqual(cutover, { root: index, worker: index,
        sealed: { preselectionArchiveSha256: 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad' },
        plain: { messages: [], investigationReceipts: [] },
        evidence: { version: 1, receipts: [], investigations: [] } })
      await tx.$executeRaw`CREATE TEMP TABLE message_reference_lists (id integer) ON COMMIT DROP`
      await seed()
      await tx.$executeRawUnsafe(migration)
      const [unknown] = await tx.$queryRaw<{ roots: number; archives: number; sealed: number; plain: number }[]>
        `SELECT (SELECT count(*)::int FROM runs WHERE NOT context_view ? 'investigations') AS roots,
          (SELECT count(*)::int FROM run_context_evidence WHERE sources = '[]') AS archives,
          (SELECT count(*)::int FROM run_worker_contexts
            WHERE crash_archive IS NOT NULL AND crash_state IS NULL) AS sealed,
          (SELECT count(*)::int FROM run_worker_contexts WHERE crash_state = '{"messages":[]}') AS plain`
      assert.deepEqual(unknown, { roots: 1, archives: 1, sealed: 1, plain: 1 })
    })
  } finally { await db.$disconnect() }
})
