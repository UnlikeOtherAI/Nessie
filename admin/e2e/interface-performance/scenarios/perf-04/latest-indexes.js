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
import { seedLatestIndexFixture } from './latest-index-fixture.js'

const repoRoot = fileURLToPath(new URL('../../../../../', import.meta.url))
const json = value => JSON.stringify(value, (_key, item) => typeof item === 'bigint' ? item.toString() : item, 2)
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))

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
  const sql = new pg.Client({ connectionString: process.env.DATABASE_URL })
  const observe = new pg.Client({ connectionString: process.env.DATABASE_URL })
  const meter = createDatabaseMeasurement(prisma)
  const report = { schemaVersion: 1, proof: 'real-postgres-canonical-latest-index-investigation',
    host: hostname(), revision: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repoRoot,
      encoding: 'utf8', windowsHide: true }).trim(), recordedAt: new Date().toISOString(),
    samplesPerPlan: 1, warmupsPerPlan: 1, fixture: null, variants: [], limitations: [
      'N1 EXPLAIN/query-work evidence only; elapsed time is not a latency acceptance result.',
      'Prepared local SpaceViewer; no signed HTTP or live UOA admission claim.',
      'Selected-body materialization is covered by separate Prisma-result fixtures.',
      'Temporary indexes cover this isolated database; no production migration or adoption is implied.',
      'EXPLAIN UPDATE is rolled back; WAL/buffer work still occurs and is reported.',
      'Lock polling can miss short-held locks; observations are a lower bound, not a lock-safety proof.',
    ] }
  let capture = null
  prisma.$on('query', event => {
    if (capture) capture.push({ sql: event.query, params: JSON.parse(event.params) })
  })
  const ownedIndexes = new Set()
  const expectedIds = new Map()
  let fixture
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
    try {
      const result = await sql.query(`EXPLAIN (ANALYZE, BUFFERS, WAL, FORMAT JSON)
        UPDATE knowledge_pages SET updated_at = updated_at + INTERVAL '1 second'
        WHERE id = ANY($1::uuid[])`, [fixture.target.ids.slice(1000, 2000)])
      return result.rows[0]['QUERY PLAN'][0]
    } finally { await sql.query('ROLLBACK') }
  }
  const createCandidate = async (name, definition) => {
    const present = await sql.query('SELECT to_regclass($1) AS relation', [name])
    assert.equal(present.rows[0].relation, null, 'Never adopt or drop a pre-existing index')
    const locks = new Map()
    let finished = false
    const started = performance.now()
    // A failed concurrent build can leave an invalid index. Ownership starts
    // before the CREATE, so the outer cleanup covers that failure too.
    ownedIndexes.add(name)
    const building = sql.query(`CREATE INDEX CONCURRENTLY ${name} ON knowledge_pages ${definition}`)
      .then(() => ({ error: null }), error => ({ error }))
      .finally(() => { finished = true })
    try {
      while (!finished) {
        const rows = await observe.query(`SELECT l.mode, l.granted, c.relname
          FROM pg_locks l LEFT JOIN pg_class c ON c.oid = l.relation
          WHERE l.pid = $1 AND l.locktype = 'relation'`, [sql.processID])
        for (const row of rows.rows) locks.set(`${row.mode}:${row.granted}:${row.relname}`, row)
        await delay(25)
      }
    } finally {
      // Finish the owning CREATE even if lock observation fails; a rejected
      // query is contained immediately instead of becoming an unhandled promise.
      const result = await building
      if (result.error) throw result.error
    }
    const size = await sql.query('SELECT pg_relation_size($1::regclass)::text AS bytes', [name])
    return { indexBytes: Number(size.rows[0].bytes), createElapsedMs: performance.now() - started,
      observedBuildLocks: [...locks.values()] }
  }
  try {
    await Promise.all([sql.connect(), observe.connect()])
    await sql.query("SET lock_timeout = '5s'")
    await sql.query("SET statement_timeout = '120s'")
    fixture = await seedLatestIndexFixture(prisma)
    report.fixture = fixture.fixture
    await sql.query('ANALYZE knowledge_pages')
    await sql.query('ANALYZE knowledge_spaces')
    await sql.query('ANALYZE knowledge_page_versions')
    const existing = await sql.query(`SELECT indexname, indexdef FROM pg_indexes
      WHERE tablename = 'knowledge_pages' ORDER BY indexname`)
    report.existingIndexes = existing.rows
    const variants = [
      { name: 'existing', definition: null },
      { name: 'knowledge_pages_perf04_org_updated_idx', definition: '(organization_id, updated_at DESC, id DESC)' },
      { name: 'knowledge_pages_perf04_active_updated_idx', definition: `(organization_id, updated_at DESC, id DESC)
        WHERE deleted_at IS NULL AND status <> 'archived'::"KnowledgePageStatus" AND kind <> 'folder'::"KnowledgePageKind"` },
    ]
    for (const variant of variants) {
      const entry = { name: variant.name, build: variant.definition
        ? await createCandidate(variant.name, variant.definition) : null, cases: [], update: null }
      report.variants.push(entry)
      for (const sample of fixture.cases) {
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
      entry.update = await updateCost()
      await persist()
      if (variant.definition) {
        await sql.query(`DROP INDEX CONCURRENTLY ${variant.name}`)
        ownedIndexes.delete(variant.name)
      }
      console.log(`PERF04 Latest work/cost captured: ${variant.name}`)
    }
  } finally {
    capture = null
    for (const name of ownedIndexes) await sql.query(`DROP INDEX CONCURRENTLY IF EXISTS ${name}`)
    await fixture?.cleanup()
    await persist()
    await prisma.$disconnect()
    await Promise.all([sql.end(), observe.end()])
  }
  return report
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { values } = parseArgs({ options: { evidence: { type: 'string' } } })
  await evaluateLatestIndexes(values)
}
