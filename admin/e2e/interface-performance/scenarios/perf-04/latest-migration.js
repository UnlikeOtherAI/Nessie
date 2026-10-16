import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { isAbsolute, relative, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { PrismaClient } from '@prisma/client'
import pg from 'pg'
import { listNativeLatestPages } from '../../../../../packages/knowledge/src/native-latest-pages.ts'

const repoRoot = fileURLToPath(new URL('../../../../../', import.meta.url))
const indexName = 'knowledge_pages_active_updated_idx'
const migration = '20261016180000_knowledge_pages_active_updated_index'
const failureFact = error => ({ name: error.name, code: error.code ?? null })

/** Applies only the dedicated database's pending migrations and checks real predicates. */
export const verifyLatestMigration = async ({ evidence }) => {
  assert.ok(!process.env.CI)
  assert.equal(new URL(process.env.DATABASE_URL).pathname.slice(1), 'nessie_interface_perf_20261016_04')
  assert.ok(evidence && isAbsolute(evidence) && relative(repoRoot, evidence).startsWith('..')
    && !evidence.replaceAll('\\', '/').includes('/.worktrees/'))
  const prisma = new PrismaClient()
  const sql = new pg.Client({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 5000 })
  const organizationId = randomUUID()
  const report = { proof: 'real-postgres-latest-partial-index-migration', migration,
    revision: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repoRoot, encoding: 'utf8', windowsHide: true }).trim(),
    index: null, orderedResultEquivalent: false, crossings: [], failure: null, cleanupFailures: [],
    limitations: ['Dedicated migrated database upgrade only; not the full supported-window restore smoke.',
      'The permanent index remains deployed; every synthetic fixture row is removed.',
      'No latency claim. Controlled read-plan and concurrent-lock costs are recorded separately.'] }
  let primaryError
  sql.on('error', error => report.cleanupFailures.push({ phase: 'sql.connection', ...failureFact(error) }))
  try {
    await sql.connect()
    assert.equal((await sql.query('SELECT to_regclass($1) AS relation', [indexName])).rows[0].relation, null)
    const pending = await sql.query('SELECT migration_name FROM _prisma_migrations WHERE finished_at IS NULL AND rolled_back_at IS NULL')
    assert.deepEqual(pending.rows, [], 'never mask an existing parked migration')
    await prisma.organization.create({ data: { id: organizationId, name: `Latest migration ${randomUUID()}` } })
    const project = await prisma.project.create({ data: { organizationId, name: 'Latest migration' } })
    const team = await prisma.team.create({ data: { projectId: project.id, name: 'Latest migration' } })
    const space = await prisma.knowledgeSpace.create({ data: { organizationId, projectId: project.id,
      teamId: team.id, name: 'Latest migration', createdBy: 'fixture' } })
    const stamp = new Date('2026-10-16T09:00:00Z')
    const pages = Array.from({ length: 100 }, (_, index) => ({ id: randomUUID(), organizationId,
      projectId: project.id, teamId: team.id, spaceId: space.id, title: `Migration page ${index}`,
      createdBy: 'fixture', updatedAt: new Date(stamp.getTime() + index * 1000) }))
    await prisma.knowledgePage.createMany({ data: pages })
    const viewer = { baseEntitled: true, bypass: false, organizationRole: 'member', uoaMembershipVerified: false,
      userId: randomUUID(), projectIds: new Set([project.id]), visibleAgentIds: new Set(),
      team: { teamId: team.id, projectIds: new Set([project.id]), agentIds: new Set() } }
    const input = { organizationId, viewer, limit: 50 }
    const ids = async () => (await listNativeLatestPages(prisma, input)).data.map(row => row.id)
    const before = await ids()
    execFileSync(process.execPath, [resolve(repoRoot, 'node_modules/prisma/build/index.js'),
      'migrate', 'deploy', '--schema', resolve(repoRoot, 'api/prisma/schema.prisma')],
    { cwd: repoRoot, env: process.env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    const definition = await sql.query(`SELECT i.indisvalid, i.indisready, pg_get_indexdef(i.indexrelid) AS definition,
      pg_get_expr(i.indpred, i.indrelid) AS predicate FROM pg_index i WHERE i.indexrelid = $1::regclass`, [indexName])
    report.index = definition.rows[0]
    assert.ok(report.index.indisvalid && report.index.indisready)
    assert.ok(report.index.definition.includes('(organization_id, updated_at DESC, id DESC)'))
    assert.ok(report.index.predicate.includes('deleted_at IS NULL')
      && report.index.predicate.includes("status <> 'archived'") && report.index.predicate.includes("kind <> 'folder'"))
    assert.deepEqual(await ids(), before)
    report.orderedResultEquivalent = true
    assert.equal((await sql.query('SELECT count(*)::int AS count FROM _prisma_migrations WHERE migration_name=$1 AND finished_at IS NOT NULL',
      [migration])).rows[0].count, 1)
    const crossing = pages.at(-1)
    for (const [field, excluded, restored] of [['status', 'archived', 'draft'],
      ['deletedAt', new Date(), null], ['kind', 'folder', 'document']]) {
      await prisma.knowledgePage.update({ where: { id: crossing.id }, data: { [field]: excluded } })
      assert.ok(!(await ids()).includes(crossing.id))
      await prisma.knowledgePage.update({ where: { id: crossing.id }, data: { [field]: restored } })
      assert.ok((await ids()).includes(crossing.id))
      report.crossings.push({ field, exclusionAndRestorationPassed: true })
    }
  } catch (error) { primaryError = error; report.failure = failureFact(error) }
  finally {
    for (const [phase, action] of [['fixture', () => prisma.organization.deleteMany({ where: { id: organizationId } })],
      ['prisma.disconnect', () => prisma.$disconnect()], ['sql.disconnect', () => sql.end()]]) {
      try { await action() } catch (error) { report.cleanupFailures.push({ phase, ...failureFact(error) }) }
    }
    try {
      await mkdir(evidence, { recursive: true })
      await writeFile(resolve(evidence, 'latest-migration.json'), `${JSON.stringify(report, null, 2)}\n`)
    } catch (error) { report.cleanupFailures.push({ phase: 'persist', ...failureFact(error) }); console.error(JSON.stringify(report)) }
  }
  if (report.failure) throw primaryError
  assert.deepEqual(report.cleanupFailures, [])
  return report
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { values } = parseArgs({ options: { evidence: { type: 'string' } } })
  try { console.log(JSON.stringify(await verifyLatestMigration(values))) }
  catch (error) { console.error(JSON.stringify({ proof: 'latest-migration-failed', ...failureFact(error) })); process.exitCode = 1 }
}
