import assert from 'node:assert/strict'
import { spawnSync, execFileSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { hostname } from 'node:os'
import { createRequire } from 'node:module'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { Pool } from 'pg'

const latest = '20261016211500_realtime_original_delivery_routing'
const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const prisma = join(repo, 'api/prisma')
const prismaCli = createRequire(import.meta.url).resolve('prisma/build/index.js')
const { values } = parseArgs({ options: { evidence: { type: 'string' } } })
assert.ok(values.evidence && isAbsolute(values.evidence), 'Use an absolute external evidence directory')
const directory = resolve(values.evidence)
assert.ok(!directory.replaceAll('\\', '/').includes('/.worktrees/'))
assert.ok(process.env.DATABASE_URL, 'Privately export the dedicated PERF-07 database')
assert.equal(new URL(process.env.DATABASE_URL).pathname.slice(1), 'nessie_interface_perf_20261016_07')
await mkdir(directory, { recursive: true })
const hash = (value: string | Buffer) => createHash('sha256').update(value).digest('hex')
const source = await readFile(join(prisma, 'migrations', latest, 'migration.sql'))
// Refuse any unfamiliar wrapper/body. The probe can never execute its COMMIT.
const statements = source.toString().split(/\r?\n/).map((line) => line.trim())
  .filter((line) => line && !line.startsWith('--'))
assert.deepEqual(statements, ['BEGIN;', "SET LOCAL lock_timeout = '5s';",
  'ALTER TABLE realtime_events ADD COLUMN delivery_routing JSONB;', 'COMMIT;'])
const body = statements.slice(1, -1).join('\n')
const history = (await readdir(join(prisma, 'migrations'), { withFileTypes: true }))
  .filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort()
assert.equal(history.at(-1), latest, 'Exclude only the exact admitted latest migration')
const staged = join(directory, 'history-before-routing')
const manifest: { path: string; sha256: string }[] = []
const copyExact = async (relative: string) => {
  const bytes = await readFile(join(prisma, relative))
  const destination = join(staged, relative)
  await mkdir(dirname(destination), { recursive: true })
  const existing = await readFile(destination).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error
    return null
  })
  if (existing) assert.equal(hash(existing), hash(bytes), 'Previously staged immutable input must match')
  else await writeFile(destination, bytes)
  manifest.push({ path: relative.replaceAll('\\', '/'), sha256: hash(bytes) })
}
await copyExact('schema.prisma')
await copyExact('migrations/migration_lock.toml')
for (const name of history.filter((name) => name !== latest)) await copyExact(`migrations/${name}/migration.sql`)
const stagedNames = (await readdir(join(staged, 'migrations'), { withFileTypes: true }))
  .filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort()
assert.deepEqual(stagedNames, history.filter((name) => name !== latest))
const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 3 })
const organizationId = randomUUID()
const report = {
  revision: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8', windowsHide: true }).trim(),
  hostname: hostname(), organizationId, migration: latest, migrationSha256: hash(source), copiedHistory: manifest,
  method: 'DB07-only populated-table proof: rollback-only body probe, then Prisma commits the untouched full source.',
  elapsedBoundary: 'Descriptive setup elapsed during an overlapping compiler reservation; not accepted latency samples.',
  populatedRows: 20_000, before: null as unknown, afterProbe: null as unknown, afterDeploy: null as unknown,
  deploys: [] as unknown[], probe: null as unknown, ledger: null as unknown, failure: null as unknown,
}
const save = () => writeFile(join(directory, 'migration-proof.json'), `${JSON.stringify(report, null, 2)}\n`)
const deploy = (schema: string, phase: string) => {
  const started = performance.now()
  const child = spawnSync(process.execPath, [prismaCli, 'migrate', 'deploy', '--schema', schema], {
      cwd: repo, encoding: 'utf8', windowsHide: true,
      env: { ...process.env, NODE_OPTIONS: '--max-old-space-size=5120' }, maxBuffer: 4 * 1024 * 1024,
    })
  report.deploys.push({ phase, elapsedMs: performance.now() - started, exitCode: child.status,
    outputSha256: hash(`${child.stdout ?? ''}\n${child.stderr ?? ''}`), errorType: child.error?.name ?? null })
  // Raw subprocess output and environment never enter evidence or console.
  assert.equal(child.status, 0, `${phase} Prisma deploy failed; inspect the private process, not a published URL`)
}
const table = async () => (await pool.query(`SELECT
  pg_relation_filenode('realtime_events'::regclass)::text AS filenode,
  pg_relation_size('realtime_events'::regclass)::text AS heap_bytes,
  pg_total_relation_size('realtime_events'::regclass)::text AS total_bytes,
  (SELECT count(*)::integer FROM realtime_events WHERE organization_id = $1) AS fixture_rows`, [organizationId])).rows[0]
const columnExists = async () => {
  const result = await pool.query(`SELECT EXISTS (SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'realtime_events' AND column_name = 'delivery_routing') AS present`)
  return result.rows[0].present as boolean
}
try {
  assert.equal((await pool.query('SELECT current_database() AS database')).rows[0].database,
    'nessie_interface_perf_20261016_07')
  assert.equal(await columnExists(), false, 'This proof must precede the first admitted routing migration')
  deploy(join(staged, 'schema.prisma'), 'unchanged-history-before-routing')
  const applied = await pool.query<{ migration_name: string; checksum: string }>(
    'SELECT migration_name, checksum FROM _prisma_migrations WHERE finished_at IS NOT NULL ORDER BY migration_name')
  assert.deepEqual(applied.rows.map((row) => row.migration_name), stagedNames)
  for (const row of applied.rows) assert.equal(row.checksum,
    manifest.find((file) => file.path === `migrations/${row.migration_name}/migration.sql`)?.sha256)
  await pool.query(`INSERT INTO organizations (id, name, created_at, updated_at)
    VALUES ($1, 'PERF07 migration fixture', now(), now())`, [organizationId])
  await pool.query(`INSERT INTO realtime_events (organization_id, recipient_user_id, event_type, payload)
    SELECT $1::uuid, $2::uuid, 'test.migration',
      jsonb_build_object('fixture', repeat(md5(n::text), 32)) FROM generate_series(1, $3::integer) n`,
  [organizationId, randomUUID(), report.populatedRows])
  report.before = await table()
  const locker = await pool.connect()
  const probe = await pool.connect()
  let errorCode: string | null = null
  let unexpectedlySucceeded = false
  let elapsedMs = 0
  try {
    await locker.query('BEGIN')
    await locker.query('LOCK TABLE realtime_events IN ACCESS SHARE MODE')
    await probe.query('BEGIN')
    const started = performance.now()
    try { await probe.query(body); unexpectedlySucceeded = true }
    catch (error) { errorCode = (error as { code?: string }).code ?? 'unknown' }
    finally { elapsedMs = performance.now() - started }
  } finally {
    // Always rollback, including the unexpected-success arm; no migration
    // ledger is touched by this probe and its source COMMIT is never invoked.
    try { await probe.query('ROLLBACK') }
    finally {
      try { await locker.query('ROLLBACK') }
      finally { probe.release(); locker.release() }
    }
  }
  report.probe = { elapsedMs, errorCode, unexpectedlySucceeded, rollbackOnly: true,
    tested: 'Exact SET LOCAL/ALTER body; evaluator BEGIN/ROLLBACK replaces source wrapper only for this probe' }
  report.afterProbe = await table()
  await save()
  assert.equal(unexpectedlySucceeded, false)
  assert.equal(errorCode, '55P03', 'The held relation must produce the admitted lock-timeout refusal')
  assert.equal(await columnExists(), false, 'The probe must leave the actual column absent')
  assert.deepEqual(report.afterProbe, report.before)
  deploy(join(prisma, 'schema.prisma'), 'untouched-complete-routing-migration')
  report.afterDeploy = await table()
  report.ledger = (await pool.query(`SELECT migration_name, checksum, applied_steps_count,
    started_at, finished_at, rolled_back_at FROM _prisma_migrations WHERE migration_name = $1`, [latest])).rows
  const ledger = (report.ledger as { checksum: string; finished_at: Date | null; rolled_back_at: Date | null }[])[0]
  assert.ok(ledger?.finished_at)
  assert.equal(ledger.rolled_back_at, null)
  assert.equal(ledger.checksum, hash(source), 'Prisma commits the original immutable file, not the probe body')
  assert.equal(await columnExists(), true)
  assert.deepEqual(report.afterDeploy, report.before, 'Nullable metadata-only ADD preserves populated heap and rows')
  await save()
  console.log('Saved DB07 migration and rollback-only lock receipts; no connection URL or credentials persisted.')
} catch (error) {
  report.failure = { type: error instanceof Error ? error.name : typeof error }
  await save()
  throw error
} finally {
  try {
    if ((await pool.query("SELECT to_regclass('public.organizations') AS relation")).rows[0].relation) {
      await pool.query('DELETE FROM organizations WHERE id = $1', [organizationId])
    }
  } finally { await pool.end() }
}
