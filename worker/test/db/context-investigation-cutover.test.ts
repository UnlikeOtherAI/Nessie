import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { PrismaClient } from '@prisma/client'
import { runDatabaseTest } from './support.js'

const migrations = new URL('../../../api/prisma/historical-test-fixtures/', import.meta.url)
const viewCutover = '20261122131800_context_investigation_receipts'
const noteCutover = '20261122131959_pre_investigation_checkpoint_sources'

runDatabaseTest('only pre-selection working views, archives and inline snapshots receive cutover provenance', async () => {
  const migration = await readFile(new URL(viewCutover + '/migration.sql', migrations), 'utf8')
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

runDatabaseTest('both pending cutovers drain old replicas and convert their final committed writes', async () => {
  const manifest: { migration: string }[] = JSON.parse(await readFile(
    new URL('../deploy-incompatible-migrations.json', migrations), 'utf8'))
  const squash: { squashedThrough: string } = JSON.parse(await readFile(
    new URL('../baseline-squash.json', migrations), 'utf8'))
  const sql = []
  for (const name of [viewCutover, noteCutover]) {
    assert.ok(
      manifest.some(entry => entry.migration === name) || squash.squashedThrough >= name,
      `deployment must drain before ${name} or cover it in the squashed baseline`,
    )
    sql.push(await readFile(new URL(name + '/migration.sql', migrations), 'utf8'))
  }
  // Keep these legacy tables private to one connection across the writer commit and migration transactions.
  const url = new URL(process.env.DATABASE_URL!)
  url.searchParams.set('connection_limit', '1')
  const db = new PrismaClient({ datasourceUrl: url.toString() })
  try {
    await db.$executeRaw`SET search_path TO pg_temp`
    await db.$executeRaw`CREATE TEMP TABLE runs (context_view jsonb)`
    await db.$executeRaw`CREATE TEMP TABLE run_worker_contexts (view jsonb, view_bytes int, crash_archive bytea,
      crash_state jsonb, crash_bytes int)`
    await db.$executeRaw`CREATE TEMP TABLE run_context_evidence (sources jsonb, metadata_bytes int)`
    await db.$executeRaw`CREATE TEMP TABLE run_checkpoints (id text, task_id text, run_id text, reason text,
      generation int, sources jsonb)`
    await db.$executeRaw`CREATE TEMP TABLE tasks (id text, run_id text)`
    await db.$executeRaw`CREATE TEMP TABLE task_events (task_id text, event_type text, payload jsonb)`
    await db.$executeRaw`INSERT INTO runs VALUES ('{"manifest":{"revision":1}}')`
    await db.$transaction(async writer => {
      await writer.$executeRaw`UPDATE runs SET context_view = '{"manifest":{"revision":2}}'`
      await writer.$executeRaw`INSERT INTO tasks VALUES ('task','run')`
      await writer.$executeRaw`INSERT INTO run_checkpoints VALUES
        ('checkpoint','task','run','card_response',2,'[{"url":"https://example.org/last"}]')`
      await writer.$executeRaw`INSERT INTO task_events VALUES ('task','run.checkpointed',
        '{"checkpointId":"checkpoint","runId":"run","generation":2,"reason":"card_response"}')`
    })
    for (const migration of sql) await db.$executeRawUnsafe(migration)
    const [result] = await db.$queryRaw<{ revision: number; sources: unknown }[]>`
      SELECT (context_view #>> '{investigations,revision}')::int AS revision, sources FROM runs, run_checkpoints`
    assert.deepEqual(result, { revision: 2, sources: { version: 1,
      links: [{ url: 'https://example.org/last' }], investigationReceipts: [] } })
  } finally { await db.$disconnect() }
})
