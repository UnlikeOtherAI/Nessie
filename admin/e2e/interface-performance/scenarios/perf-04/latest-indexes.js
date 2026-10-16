import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { hostname } from 'node:os'
import { isAbsolute, relative, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { performance } from 'node:perf_hooks'
import { parseArgs } from 'node:util'
import { PrismaClient } from '@prisma/client'
import pg from 'pg'
import { listNativeLatestPages } from '../../../../../packages/knowledge/src/native-latest-pages.ts'
import { createDatabaseMeasurement } from '../../harness/database-measurement.mjs'
import { createLatestIndexFixture } from './latest-index-fixture.js'

const repoRoot = fileURLToPath(new URL('../../../../../', import.meta.url))
const json = value => JSON.stringify(value, (_key, item) => typeof item === 'bigint' ? item.toString() : item, 2)
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
const describeFailure = error => ({ name: error instanceof Error ? error.name : 'NonErrorThrow',
  code: typeof error?.code === 'string' ? error.code : null,
  // The phase, error family and structured DB code are sufficient diagnostics.
  // Do not persist driver messages/stacks that could contain connection data.
  ...(error instanceof AggregateError ? { errors: error.errors.map(describeFailure) } : {}) })

/** N1 physical-work/cost investigation. Temporary indexes are never a migration. */
export const evaluateLatestIndexes = async ({ evidence }) => {
  assert.ok(!process.env.CI, 'The isolated index investigation is local only')
  assert.ok(evidence && isAbsolute(evidence), 'Use an absolute evidence directory')
  assert.ok(relative(repoRoot, evidence).startsWith('..') && !evidence.replaceAll('\\', '/').includes('/.worktrees/'),
    'Evidence must stay outside every worktree')
  assert.ok(process.env.DATABASE_URL, 'Privately export the allocated database URL')
  assert.equal(new URL(process.env.DATABASE_URL).pathname.slice(1), 'nessie_interface_perf_20261016_04')
  const connection = new URL(process.env.DATABASE_URL)
  connection.searchParams.set('connection_limit', '4')
  connection.searchParams.set('pool_timeout', '60')
  const prisma = new PrismaClient({ datasources: { db: { url: connection.href } },
    log: [{ emit: 'event', level: 'query' }] })
  const sql = new pg.Client({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 5000 })
  const observe = new pg.Client({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 5000 })
  const fixtureOwner = createLatestIndexFixture(prisma)
  const meter = createDatabaseMeasurement(prisma)
  const report = { schemaVersion: 1, proof: 'real-postgres-canonical-latest-index-investigation',
    host: hostname(), revision: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repoRoot,
      encoding: 'utf8', windowsHide: true }).trim(), recordedAt: new Date().toISOString(),
    samplesPerPlan: 1, warmupsPerPlan: 1, fixture: null, variants: [], writeCosts: [], failure: null,
    operationErrors: [], cleanup: [], ownedOrganizationIds: [],
    remainingOwnedIndexes: [], remainingOwnedOrganizations: [], limitations: [
      'N1 EXPLAIN/query-work evidence only; elapsed time is not a latency acceptance result.',
      'Prepared local SpaceViewer; no signed HTTP or live UOA admission claim.',
      'Selected-body materialization is covered by separate Prisma-result fixtures.',
      'Temporary indexes cover this isolated database; no production migration or adoption is implied.',
      'EXPLAIN UPDATE is rolled back; WAL/buffer work still occurs and is reported.',
      'Lock polling can miss short-held locks; observations are a lower bound, not a lock-safety proof.',
      'Read variants and baseline controls precede all UPDATE/lock-write probes on an unchanged heap.',
      'Sequential rolled-back UPDATE probes still change physical state; their WAL is descriptive, not a causal index delta.',
    ] }
  let capture = null
  prisma.$on('query', event => {
    if (capture) capture.push({ sql: event.query, params: JSON.parse(event.params) })
  })
  const ownedIndexes = new Set()
  const expectedIds = new Map()
  let fixture
  let primaryError
  let phase = 'connect'
  const cleanupErrors = []
  const recordOperationFailure = (name, error) => {
    if (!report.failure) {
      primaryError = error
      report.failure = { phase: name, error: describeFailure(error) }
    } else if (error !== primaryError) report.operationErrors.push({ phase: name, error: describeFailure(error) })
  }
  // pg emits idle connection failures as events rather than query rejections.
  // Keep them on the same evidence/finalization path instead of crashing early.
  sql.on('error', error => recordOperationFailure('connection.sql', error))
  observe.on('error', error => recordOperationFailure('connection.observer', error))
  const recordCleanupFailure = (name, error) => {
    cleanupErrors.push(error)
    report.cleanup.push({ phase: name, status: 'failed', error: describeFailure(error) })
  }
  const attemptCleanup = async (name, action) => {
    try {
      await action()
      report.cleanup.push({ phase: name, status: 'completed' })
    } catch (error) { recordCleanupFailure(name, error) }
  }
  const persist = async () => {
    await mkdir(evidence, { recursive: true })
    await writeFile(resolve(evidence, 'latest-indexes.json'), `${json(report)}\n`)
  }
  const explain = async query => {
    const result = await sql.query(`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${query.sql}`, query.params)
    return result.rows[0]['QUERY PLAN'][0]
  }
  const updateCost = async () => {
    await sql.query('BEGIN')
    let updateError
    try {
      const result = await sql.query(`EXPLAIN (ANALYZE, BUFFERS, WAL, FORMAT JSON)
        UPDATE knowledge_pages SET updated_at = updated_at + INTERVAL '1 second'
        WHERE id = ANY($1::uuid[])`, [fixture.target.ids.slice(1000, 2000)])
      return result.rows[0]['QUERY PLAN'][0]
    } catch (error) {
      updateError = error
      throw error
    } finally {
      try { await sql.query('ROLLBACK') }
      catch (error) {
        if (!updateError) throw error
        recordCleanupFailure('update.rollback', error)
      }
    }
  }
  const createCandidate = async (name, definition, probeWrite = false) => {
    const present = await sql.query('SELECT to_regclass($1) AS relation', [name])
    assert.equal(present.rows[0].relation, null, 'Never adopt or drop a pre-existing index')
    const locks = new Map()
    let snapshotHeld = false
    let writeProbe = null
    if (probeWrite) {
      await observe.query('BEGIN ISOLATION LEVEL REPEATABLE READ')
      snapshotHeld = true
      await observe.query('SELECT id FROM knowledge_pages WHERE id = $1::uuid', [fixture.target.ids[0]])
    }
    let finished = false
    const started = performance.now()
    // A failed concurrent build can leave an invalid index. Ownership starts
    // before the CREATE, so the outer cleanup covers that failure too.
    ownedIndexes.add(name)
    const building = sql.query(`CREATE INDEX CONCURRENTLY ${name} ON knowledge_pages ${definition}`)
      .then(() => ({ error: null }), error => ({ error }))
      .finally(() => { finished = true })
    let observationError
    try {
      while (!finished) {
        const rows = await observe.query(`SELECT l.mode, l.granted, c.relname
          FROM pg_locks l LEFT JOIN pg_class c ON c.oid = l.relation
          WHERE l.pid = $1 AND l.locktype = 'relation'`, [sql.processID])
        for (const row of rows.rows) locks.set(`${row.mode}:${row.granted}:${row.relname}`, row)
        if (snapshotHeld && rows.rows.some(row => row.mode === 'ShareUpdateExclusiveLock'
          && row.granted && row.relname === 'knowledge_pages')) {
          const writeStarted = performance.now()
          const affectedRows = await prisma.$executeRawUnsafe(
            'UPDATE knowledge_pages SET updated_at = updated_at WHERE id = $1::uuid', fixture.target.ids[0])
          assert.equal(affectedRows, 1, 'DML probe may change only its one owned fixture row')
          writeProbe = { affectedRows, elapsedMs: performance.now() - writeStarted,
            proof: 'owned DML completed while concurrent index held ShareUpdateExclusiveLock and old snapshot remained held' }
          await observe.query('ROLLBACK')
          snapshotHeld = false
        }
        await delay(25)
      }
    } catch (error) { observationError = error }
    finally {
      if (snapshotHeld) {
        try { await observe.query('ROLLBACK') }
        catch (error) { recordCleanupFailure(`snapshot.${name}`, error) }
      }
    }
    // Finish the owning CREATE even if observation fails; retain the first
    // failure and report a concurrent build failure without replacing it.
    const result = await building
    if (observationError) {
      if (result.error) report.operationErrors.push({ phase: `create.${name}`, error: describeFailure(result.error) })
      throw observationError
    }
    if (result.error) throw result.error
    if (probeWrite) assert.ok(writeProbe, 'A real held-snapshot lock and concurrent DML must be observed')
    const size = await sql.query('SELECT pg_relation_size($1::regclass)::text AS bytes', [name])
    return { indexBytes: Number(size.rows[0].bytes), createElapsedMs: performance.now() - started,
      observedBuildLocks: [...locks.values()], writeProbe }
  }
  try {
    // Settle both connects before cleanup can disconnect either client.
    const connections = await Promise.allSettled([sql.connect(), observe.connect()])
    const failed = connections.flatMap((result, index) => result.status === 'rejected'
      ? [{ phase: index === 0 ? 'connect.sql' : 'connect.observer', error: result.reason }] : [])
    if (failed.length) {
      for (const failure of failed.slice(1)) report.operationErrors.push({ phase: failure.phase,
        error: describeFailure(failure.error) })
      phase = failed[0].phase
      throw failed[0].error
    }
    phase = 'configure'
    for (const client of [sql, observe]) {
      await client.query("SET lock_timeout = '5s'")
      await client.query("SET statement_timeout = '120s'")
    }
    phase = 'seed'
    fixture = await fixtureOwner.seed()
    report.fixture = fixture.fixture
    phase = 'analyze'
    await sql.query('ANALYZE knowledge_pages')
    await sql.query('ANALYZE knowledge_spaces')
    await sql.query('ANALYZE knowledge_page_versions')
    const existing = await sql.query(`SELECT indexname, indexdef FROM pg_indexes
      WHERE tablename = 'knowledge_pages' ORDER BY indexname`)
    report.existingIndexes = existing.rows
    const candidates = [
      { name: 'knowledge_pages_perf04_org_updated_idx', definition: '(organization_id, updated_at DESC, id DESC)' },
      { name: 'knowledge_pages_perf04_active_updated_idx', definition: `(organization_id, updated_at DESC, id DESC)
        WHERE deleted_at IS NULL AND status <> 'archived'::"KnowledgePageStatus" AND kind <> 'folder'::"KnowledgePageKind"` },
    ]
    const variants = [{ name: 'existing-before-full', definition: null }, candidates[0],
      { name: 'existing-between-candidates', definition: null }, candidates[1],
      { name: 'existing-after-partial', definition: null }]
    for (const variant of variants) {
      phase = `create.${variant.name}`
      const entry = { name: variant.name, build: null, cases: [] }
      report.variants.push(entry)
      if (variant.definition) entry.build = await createCandidate(variant.name, variant.definition)
      for (const sample of fixture.cases) {
        phase = `read.${variant.name}.${sample.name}`
        const captured = []
        capture = captured
        const read = await meter.measure(() => listNativeLatestPages(prisma, sample.input))
        capture = null
        assert.equal(read.value.data.length, 50)
        const ids = read.value.data.map(row => row.id)
        if (expectedIds.has(sample.name)) assert.deepEqual(ids, expectedIds.get(sample.name),
          'Competing indexes must preserve the canonical ordered result')
        else expectedIds.set(sample.name, ids)
        const query = captured.find(row => row.sql.includes('FROM knowledge_pages p')
          && row.sql.includes('ORDER BY p.updated_at DESC, p.id DESC'))
        assert.ok(query, `Capture the canonical ${sample.name} page query`)
        await explain(query)
        const plan = await explain(query)
        const sizeQueries = captured.filter(row => row.sql.includes('octet_length'))
        entry.cases.push({ name: sample.name, pageIds: read.value.data.map(row => row.id),
          queryCount: read.measurement.queryCount, responseBytes: Buffer.byteLength(json(read.value)),
          sql: query.sql, params: query.params, plan,
          requiredBodySizePlans: await Promise.all(sizeQueries.map(async row => ({ sql: row.sql,
            plan: await explain(row) }))) })
      }
      phase = 'persist'
      await persist()
      if (variant.definition) {
        phase = `drop.${variant.name}`
        await sql.query(`DROP INDEX CONCURRENTLY ${variant.name}`)
        ownedIndexes.delete(variant.name)
      }
      console.log(`PERF04 Latest work/cost captured: ${variant.name}`)
    }
    for (const variant of [{ name: 'existing', definition: null }, ...candidates]) {
      phase = `write-cost.${variant.name}`
      const entry = { name: variant.name, build: null, update: null }
      report.writeCosts.push(entry)
      if (variant.definition) entry.build = await createCandidate(variant.name, variant.definition, true)
      entry.update = await updateCost()
      await persist()
      if (variant.definition) {
        await sql.query(`DROP INDEX CONCURRENTLY ${variant.name}`)
        ownedIndexes.delete(variant.name)
      }
    }
  } catch (error) {
    recordOperationFailure(phase, error)
  } finally {
    capture = null
    report.ownedOrganizationIds = fixtureOwner.remainingOrganizationIds
    for (const name of ownedIndexes) await attemptCleanup(`index.${name}`, async () => {
      await sql.query(`DROP INDEX CONCURRENTLY IF EXISTS ${name}`)
      ownedIndexes.delete(name)
    })
    await attemptCleanup('fixture', () => fixtureOwner.cleanup())
    await attemptCleanup('prisma.disconnect', () => prisma.$disconnect())
    await attemptCleanup('sql.disconnect', () => sql.end())
    await attemptCleanup('observer.disconnect', () => observe.end())
    report.remainingOwnedIndexes = [...ownedIndexes]
    report.remainingOwnedOrganizations = fixtureOwner.remainingOrganizationIds
    // Persist after disconnect attempts so their outcomes survive as evidence.
    // A persistence failure cannot prevent cleanup or replace the primary fault.
    try { await persist() }
    catch (error) { recordCleanupFailure('evidence.persist', error) }
  }
  if (cleanupErrors.length) console.error(json({ proof: report.proof, failure: report.failure,
    cleanup: report.cleanup, remainingOwnedIndexes: report.remainingOwnedIndexes,
    remainingOwnedOrganizations: report.remainingOwnedOrganizations }))
  if (report.failure) throw primaryError
  if (cleanupErrors.length) throw new AggregateError(cleanupErrors, 'Latest investigation cleanup failed')
  return report
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { values } = parseArgs({ options: { evidence: { type: 'string' } } })
  try { await evaluateLatestIndexes(values) }
  catch (error) {
    console.error(`PERF04 Latest investigation failed: ${json(describeFailure(error))}`)
    process.exitCode = 1
  }
}
