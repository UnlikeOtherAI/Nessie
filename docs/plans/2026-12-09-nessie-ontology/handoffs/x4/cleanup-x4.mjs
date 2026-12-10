// X4 cleanup (README.md "Cleanup"): remove exactly the fixture's rows, by census, and prove none remain.
//
//   node cleanup-x4.mjs --dry-run [--key <key.json>] [--key-sha256 <hash>]   what would go; deletes nothing
//   node cleanup-x4.mjs [--key <key.json>] [--key-sha256 <hash>]             delete and verify
//
// Run only after every scheduled baseline and candidate reader has finished (cross-tests.md, X4 "Setup").
// Refuses any database but X4_DATABASE_NAME on loopback. The rows removed are the seed's census plus every newer
// row tied to it (the sessions' conversations, runs, evidence, jobs and audit rows). Pre-seed rows are never
// deleted: if one mentions a fixture id the cleanup stops before deleting anything. Rows newer than the seed that
// are not tied to the fixture are kept and listed. Deletion is one transaction that is verified before commit.
// Writes cleanup/cleanup-<timestamp>.json to X4_OUT_DIR.
import { existsSync } from 'node:fs'
import { join } from 'node:path'

import { fail, readJson, writeJson } from '../baseline/baseline-lib.mjs'
import { closure, countRows, deleteRows, existingRows, loadSchema, scanRows } from './x4-census.mjs'
import { databaseGuard, outDir, PROTOCOL, runHeader, sha256File } from './x4-shared.mjs'

const SCRIPT = 'cleanup-x4'
const args = process.argv.slice(2)
const option = (name) => (args.includes(`--${name}`) ? args[args.indexOf(`--${name}`) + 1] : null)
const dryRun = args.includes('--dry-run')
const database = databaseGuard(SCRIPT)
const keyPath = option('key') ?? join(outDir(SCRIPT), 'key.json')
if (!existsSync(keyPath)) fail(SCRIPT, `key not found: ${keyPath}`)
const keySha256 = sha256File(keyPath)
if (option('key-sha256') && option('key-sha256').toLowerCase() !== keySha256) {
  fail(SCRIPT, `key.json hashes to ${keySha256}, not ${option('key-sha256')}`, 6)
}
const key = readJson(keyPath)
if (key.protocol !== PROTOCOL || !key.census) fail(SCRIPT, 'key.json carries no X4 census')
if (key.database?.name !== database.name) fail(SCRIPT, `the key was sealed on "${key.database?.name}", not "${database.name}"`)
const { census } = key
const named = census.named

const { PrismaClient } = await import('@prisma/client')
const prisma = new PrismaClient()

/** The schedule's own state, and whether the scheduler could still claim it (trigger-scheduler-claims.ts). */
const scheduleState = async (db) => {
  const [trigger] = await db.$queryRawUnsafe(`SELECT enabled, status::text AS status, next_run_at AS "nextRunAt",
      (SELECT count(*)::int FROM agent_trigger_deliveries d WHERE d.trigger_id = t.id) AS deliveries
    FROM agent_triggers t WHERE id = $1::uuid`, named.triggerId)
  const [claimable] = await db.$queryRawUnsafe(`SELECT count(*)::int AS n FROM agent_triggers WHERE id = $1::uuid
    AND enabled AND status = 'active' AND type IN ('scheduled', 'interval') AND next_run_at IS NOT NULL`, named.triggerId)
  const [jobs] = await db.$queryRawUnsafe(`SELECT count(*)::int AS n FROM queue_jobs
    WHERE status IN ('pending', 'running') AND payload::text LIKE '%' || $1 || '%'`, named.triggerId)
  return { exists: Boolean(trigger), ...(trigger ?? {}), claimable: claimable.n, openJobsNamingIt: jobs.n }
}

try {
  const schema = await loadSchema(prisma)
  const newer = await scanRows(prisma, schema, { exclude: census.preSeedKeys })
  const tied = closure(newer, census.fixtureIds)
  // Seed rows whose keys carry no uuid are named by the census itself.
  const targets = { ...tied.rows }
  for (const [table, keys] of Object.entries(await existingRows(prisma, schema, census.rows))) {
    targets[table] = [...new Set([...(targets[table] ?? []), ...keys])].sort()
  }
  const targetIds = new Set(tied.ids)
  const preSeedTables = new Set(Object.keys(census.preSeedKeys))
  const preSeed = (await scanRows(prisma, schema, { tables: preSeedTables }))
    .filter((row) => census.preSeedKeys[row.table]?.includes(row.key))
    .filter((row) => [...row.mentions].some((id) => targetIds.has(id)) && !row.ownIds.some((id) => targetIds.has(id)))
  const before = { schedule: await scheduleState(prisma), targetRows: countRows(targets), targetTables: Object.keys(targets).length,
    seedCensusRows: countRows(census.rows), keptUntiedRows: countRows(tied.untied) }
  const header = { ...runHeader(import.meta.url, { script: SCRIPT, database }), key: { path: keyPath, sha256: keySha256 } }
  const file = join(outDir(SCRIPT, 'cleanup'), `cleanup-${new Date().toISOString().replace(/[:.]/g, '-')}.json`)
  if (dryRun || preSeed.length) {
    writeJson(file, { ...header, dryRun, before, kept: tied.untied, targets: Object.fromEntries(Object.entries(targets)
      .map(([table, keys]) => [table, keys.length])), preSeedRowsMentioningFixture: preSeed.map(({ table, key: k }) => ({ table, key: k })) })
    console.log(JSON.stringify({ dryRun, before, preSeedRowsMentioningFixture: preSeed.length, receipt: file }, null, 2))
    if (preSeed.length) fail(SCRIPT, `${preSeed.length} pre-seed row(s) mention fixture ids; nothing was deleted (see ${file})`, 8)
    process.exit(0)
  }

  const deleted = await deleteRows(prisma, schema, targets, async (tx) => {
    const left = await existingRows(tx, schema, targets)
    return countRows(left) ? left : null
  })

  // Verify after commit, from scratch: no target row, no row anywhere that names a fixture id, the named rows gone.
  const remaining = await existingRows(prisma, schema, targets)
  const residual = (await scanRows(prisma, schema)).filter((row) => [...row.mentions].some((id) => targetIds.has(id)))
    .map(({ table, key: k }) => ({ table, key: k }))
  const [counts] = await prisma.$queryRawUnsafe(`SELECT (SELECT count(*)::int FROM organizations) AS organizations,
    (SELECT count(*)::int FROM users) AS users,
    (SELECT count(*)::int FROM knowledge_pages WHERE id = $1::uuid) AS "staleNotePages",
    (SELECT count(*)::int FROM knowledge_page_versions WHERE page_id = $1::uuid) AS "staleNoteVersions",
    (SELECT count(*)::int FROM agents WHERE id = $2::uuid) AS agents`, named.staleNotePageId, named.agentId)
  const after = { schedule: await scheduleState(prisma), remainingTargetRows: countRows(remaining), residualRows: residual.length, counts }
  const checks = {
    noTargetRowRemains: countRows(remaining) === 0,
    noRowNamesAFixtureId: residual.length === 0,
    staleNoteGone: counts.staleNotePages === 0 && counts.staleNoteVersions === 0,
    scheduleGone: !after.schedule.exists,
    scheduleCannotFire: after.schedule.claimable === 0 && after.schedule.openJobsNamingIt === 0,
    agentGone: counts.agents === 0,
    fixtureWorldGone: counts.organizations === 0 && counts.users === 0,
  }
  const verdict = Object.values(checks).every(Boolean) ? 'PASS' : 'FAIL'
  writeJson(file, { ...header, dryRun: false, verdict, checks, before, after, deleted, residual, kept: tied.untied })
  console.log(JSON.stringify({ verdict, checks, before, after: { ...after, residual: residual.slice(0, 20) }, receipt: file }, null, 2))
  process.exit(verdict === 'PASS' ? 0 : 9)
} catch (error) {
  console.error(`${SCRIPT}: ${error instanceof Error ? error.message : String(error)}`)
  if (error?.refusals) console.error(JSON.stringify(error.refusals, null, 2))
  if (error?.problems) console.error(JSON.stringify(error.problems, null, 2))
  process.exitCode = 10
} finally {
  await prisma.$disconnect()
}
