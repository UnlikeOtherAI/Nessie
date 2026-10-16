import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { isAbsolute, relative, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import pg from 'pg'
import { evaluateLatestIndexes } from './latest-indexes.js'

const repoRoot = fileURLToPath(new URL('../../../../../', import.meta.url))
const candidateNames = ['knowledge_pages_perf04_org_updated_idx', 'knowledge_pages_perf04_active_updated_idx']
const failureFact = error => ({ name: error instanceof Error ? error.name : 'NonErrorThrow',
  code: typeof error?.code === 'string' ? error.code : null })

/** A real old snapshot forces CREATE and its owning DROP to fail independently. */
export const evaluateLatestIndexFailure = async ({ evidence }) => {
  assert.ok(!process.env.CI)
  assert.equal(new URL(process.env.DATABASE_URL).pathname.slice(1), 'nessie_interface_perf_20261016_04')
  assert.ok(evidence && isAbsolute(evidence) && relative(repoRoot, evidence).startsWith('..')
    && !evidence.replaceAll('\\', '/').includes('/.worktrees/'))
  const blocker = new pg.Client({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 5000 })
  const report = { proof: 'real-postgres-latest-index-cleanup-failure', n: 1,
    failure: null, primaryDriverFailure: null, cleanupFailures: [], observedLocks: [],
    driverCleanup: [], driverClientsRemaining: null, fixtureOrganizationsRemaining: null, removedOwnedIndexes: [],
    limitations: ['Actual blocked concurrent build/drop; no fake SQL or copied finalizer.',
      'Recovery evidence only, not a latency sample.'] }
  let primaryError, driverReport
  let settled = false
  let evaluation
  blocker.on('error', error => report.cleanupFailures.push({ phase: 'blocker.connection', ...failureFact(error) }))
  try {
    await blocker.connect()
    await blocker.query("SET lock_timeout = '5s'")
    await blocker.query("SET statement_timeout = '120s'")
    for (const name of candidateNames) assert.equal((await blocker.query(
      'SELECT to_regclass($1) AS relation', [name])).rows[0].relation, null)
    await blocker.query('BEGIN ISOLATION LEVEL REPEATABLE READ')
    await blocker.query('SELECT id FROM knowledge_pages LIMIT 1')
    evaluation = evaluateLatestIndexes({ evidence }).then(value => ({ value }), error => ({ error }))
      .finally(() => { settled = true })
    const locks = new Map()
    while (!settled) {
      await blocker.query('SELECT pg_stat_clear_snapshot()')
      const observed = await blocker.query(`SELECT l.mode, l.granted, a.wait_event_type, a.wait_event
        FROM pg_locks l JOIN pg_stat_activity a ON a.pid = l.pid
        WHERE a.datname = current_database() AND a.query LIKE $1
          AND l.relation = 'knowledge_pages'::regclass`, ['CREATE INDEX CONCURRENTLY knowledge_pages_perf04_%'])
      for (const row of observed.rows) locks.set(JSON.stringify(row), row)
      await new Promise(done => setTimeout(done, 100))
    }
    const outcome = await evaluation
    driverReport = JSON.parse(await readFile(resolve(evidence, 'latest-indexes.json'), 'utf8'))
    report.observedLocks = [...locks.values()]
    report.primaryDriverFailure = driverReport.failure
    report.driverCleanup = driverReport.cleanup
    assert.equal(outcome.error?.code, '55P03', 'the primary build must retain its real lock-timeout error')
    assert.equal(driverReport.failure.error.code, '55P03')
    assert.ok(driverReport.failure.phase.startsWith('create.'))
    assert.ok(driverReport.cleanup.some(row => row.phase.startsWith('index.')
      && row.status === 'failed' && row.error.code === '55P03'), 'the separate cleanup DROP must actually fail')
    for (const phase of ['fixture', 'prisma.disconnect', 'sql.disconnect', 'observer.disconnect']) {
      assert.ok(driverReport.cleanup.some(row => row.phase === phase && row.status === 'completed'))
    }
    await blocker.query('SELECT pg_stat_clear_snapshot()')
    const clients = await blocker.query(`SELECT count(*)::int AS count FROM pg_stat_activity
      WHERE datname = current_database() AND pid <> pg_backend_pid()`)
    report.driverClientsRemaining = clients.rows[0].count
    assert.equal(report.driverClientsRemaining, 0, 'the driver must disconnect every own DB client after cleanup failure')
    await blocker.query('ROLLBACK')
    assert.equal(driverReport.ownedOrganizationIds.length, 5)
    const remaining = await blocker.query('SELECT count(*)::int AS count FROM organizations WHERE id = ANY($1::uuid[])',
      [driverReport.ownedOrganizationIds])
    report.fixtureOrganizationsRemaining = remaining.rows[0].count
    assert.equal(report.fixtureOrganizationsRemaining, 0, 'a failed index drop cannot skip owned fixture cleanup')
  } catch (error) {
    primaryError = error
    report.failure = failureFact(error)
  } finally {
    // Release only this evaluation's blocker, then finish its reported index ownership.
    try { await blocker.query('ROLLBACK') }
    catch (error) { report.cleanupFailures.push({ phase: 'blocker.rollback', ...failureFact(error) }) }
    if (evaluation) await evaluation
    for (const name of driverReport?.remainingOwnedIndexes ?? []) {
      try {
        assert.ok(candidateNames.includes(name), 'never drop an unrecognized index')
        await blocker.query(`DROP INDEX CONCURRENTLY IF EXISTS ${name}`)
        report.removedOwnedIndexes.push(name)
      } catch (error) { report.cleanupFailures.push({ phase: `index.${name}`, ...failureFact(error) }) }
    }
    try { await blocker.end() }
    catch (error) { report.cleanupFailures.push({ phase: 'blocker.disconnect', ...failureFact(error) }) }
    try {
      await mkdir(evidence, { recursive: true })
      await writeFile(resolve(evidence, 'latest-index-failure.json'), `${JSON.stringify(report, null, 2)}\n`)
    } catch (error) {
      report.cleanupFailures.push({ phase: 'persist', ...failureFact(error) })
      console.error(JSON.stringify(report))
    }
  }
  if (report.failure) throw primaryError
  assert.deepEqual(report.cleanupFailures, [])
  return report
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { values } = parseArgs({ options: { evidence: { type: 'string' } } })
  try { console.log(JSON.stringify(await evaluateLatestIndexFailure(values))) }
  catch (error) {
    console.error(JSON.stringify({ proof: 'latest-index-failure-probe-failed', ...failureFact(error) }))
    process.exitCode = 1
  }
}
