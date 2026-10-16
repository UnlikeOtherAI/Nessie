import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { isAbsolute, relative, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { PrismaClient } from '@prisma/client'
import pg from 'pg'
import { createNativeKnowledgeProvider } from '../../../packages/knowledge/dist/index.js'
import { createKnowledgeAccess } from '../../../api/src/routes/knowledge-base-access.ts'
import { REPO_ROOT } from '../navigation/lib/config.mjs'
import { createDatabaseMeasurement } from './harness/database-measurement.mjs'

const { values } = parseArgs({ options: { evidence: { type: 'string' }, revision: { type: 'string' } } })
assert.ok(values.evidence && isAbsolute(values.evidence), '--evidence needs an absolute durable directory')
assert.ok(relative(REPO_ROOT, values.evidence).startsWith('..'), 'Evidence must live outside this worktree')
assert.ok(process.env.DATABASE_URL, 'Export the isolated migrated DATABASE_URL privately')
const databaseName = new URL(process.env.DATABASE_URL).pathname.slice(1)
assert.equal(databaseName, 'nessie_interface_perf_20261016_00', 'This evaluator only writes its allocated fixture database')
const measurementUrl = new URL(process.env.DATABASE_URL)
measurementUrl.searchParams.set('connection_limit', '4')
measurementUrl.searchParams.set('pool_timeout', '60')
const prisma = new PrismaClient({ datasources: { db: { url: measurementUrl.href } },
  log: [{ emit: 'event', level: 'query' }] })
const plans = new pg.Client({ connectionString: process.env.DATABASE_URL })
const meter = createDatabaseMeasurement(prisma)
const uid = (number) => `b0000000-0000-4000-8000-${String(number).padStart(12, '0')}`
const ids = { organization: uid(1), project: uid(2), team: uid(3), user: uid(4), independentProject: uid(5),
  independentTeam: uid(6), admin: uid(7) }
const fixtureTime = new Date('2026-10-16T09:00:00.000Z')
const body = 'Synthetic document revision. '.repeat(100)
const report = { schemaVersion: 1, proof: 'real-postgres-service-read', productRevision: values.revision
  ?? execFileSync('git', ['rev-parse', 'HEAD'], { cwd: REPO_ROOT, encoding: 'utf8' }).trim(),
  fixture: { ids, rows: [], bodyBytesPerRevision: Buffer.byteLength(body) }, samples: [], plans: [],
  limitations: ['Native provider and API access-reader services, not an authenticated HTTP request.',
    'One warm-up and one count sample per scale: no server latency acceptance claim.',
    'Local database membership resolves the viewer; live UOA admission is not exercised.',
    'Database transport may use a scoped SSH tunnel; elapsed time is recorded but not compared as API latency.'] }
report.evaluatorRevision = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: REPO_ROOT, encoding: 'utf8' }).trim()
report.fixture.timestamp = fixtureTime.toISOString()
report.fixture.poolConnections = 4
report.fixture.poolWaitSeconds = 60
report.limitations.push('Count profile uses a 60-second pool wait to observe the old N+1 path completely; '
  + 'the initial four-connection/10-second wait failed at 1,000 pages and is retained as separate evidence.')
let capturePlan = false
let pageQuery = null
prisma.$on('query', (event) => {
  if (capturePlan && !pageQuery && event.query.startsWith('SELECT') && event.query.includes('knowledge_pages')
    && event.query.includes('deleted_at')) pageQuery = { sql: event.query, params: JSON.parse(event.params) }
})

try {
  await plans.connect()
  await prisma.organization.upsert({ where: { id: ids.organization }, update: {},
    create: { id: ids.organization, name: 'Interface performance fixture' } })
  // This database is a local install with no IdP. These are fixture prerequisites,
  // never UOA copies. UOA browser shape and live authority remain separate proofs.
  for (const [id, role] of [[ids.user, 'member'], [ids.admin, 'admin']]) {
    await prisma.user.upsert({ where: { id }, update: {}, create: { id,
      displayName: `Performance ${role}`, email: `${id}@performance.invalid` } })
    await prisma.organizationMember.upsert({ where: {
      organizationId_userId: { organizationId: ids.organization, userId: id } },
      update: {}, create: { organizationId: ids.organization, userId: id, role } })
  }
  for (const [projectId, teamId] of [[ids.project, ids.team], [ids.independentProject, ids.independentTeam]]) {
    await prisma.project.upsert({ where: { id: projectId }, update: {}, create: {
      id: projectId, organizationId: ids.organization, name: `Performance project ${projectId.slice(-1)}` } })
    await prisma.team.upsert({ where: { id: teamId }, update: {}, create: {
      id: teamId, projectId, name: `Performance team ${teamId.slice(-1)}` } })
    await prisma.project.update({ where: { id: projectId }, data: { teamId } })
    for (const userId of [ids.user, ids.admin]) {
      await prisma.teamMember.upsert({ where: { teamId_userId: { teamId, userId } }, update: {},
        create: { teamId, userId, role: userId === ids.admin ? 'admin' : 'member' } })
      await prisma.projectMember.upsert({ where: { projectId_userId: { projectId, userId } }, update: {},
        create: { projectId, userId, role: userId === ids.admin ? 'admin' : 'member' } })
    }
  }
  const provider = createNativeKnowledgeProvider(prisma)
  const access = createKnowledgeAccess({ prisma, knowledgeProvider: provider })
  const actorContext = { actor: { actorType: 'user', actorId: ids.user, roles: ['member'] },
    tenant: { organizationId: ids.organization, projectId: ids.project, teamId: ids.team },
    actionContext: { requestId: 'interface-performance-local-fixture' } }
  const viewer = await access.buildViewer(actorContext)
  for (const pages of [100, 1000]) for (const revisions of [1, 20]) {
    const spaceId = uid(10 + (pages === 1000 ? 2 : 0) + (revisions === 20 ? 1 : 0))
    await prisma.knowledgeSpace.upsert({ where: { id: spaceId }, update: {}, create: {
      id: spaceId, name: `Performance ${pages} pages ${revisions} revisions`,
      organizationId: ids.organization, projectId: ids.project, teamId: ids.team,
      createdBy: ids.user, visibility: 'project' } })
    const pageRows = Array.from({ length: pages }, (_, index) => ({
      id: uid(100_000 * Number(spaceId.slice(-2)) + index), spaceId, organizationId: ids.organization,
      projectId: ids.project, teamId: ids.team, title: `Performance page ${index + 1}`, createdBy: ids.user,
      createdAt: fixtureTime, updatedAt: fixtureTime, position: index,
    }))
    await prisma.knowledgePage.createMany({ data: pageRows, skipDuplicates: true })
    for (let offset = 0; offset < pageRows.length; offset += 50) {
      const versions = pageRows.slice(offset, offset + 50).flatMap((page) =>
        Array.from({ length: revisions }, (_, index) => ({
        id: uid(100_000_000 + 100 * Number(page.id.slice(-9)) + index), pageId: page.id,
        versionNumber: index + 1, authorId: ids.user, authorType: 'user', body, createdAt: fixtureTime,
        })))
      await prisma.knowledgePageVersion.createMany({ data: versions, skipDuplicates: true })
    }
    const publishedIds = pageRows.filter((_page, index) => index % 2 === 0).map((page) => page.id)
    await prisma.$executeRaw`
      UPDATE knowledge_pages p
      SET published_version_id = v.id, status = 'published'
      FROM knowledge_page_versions v
      WHERE v.page_id = p.id AND v.version_number = 1 AND p.id = ANY(${publishedIds}::uuid[])
    `
    const input = { organizationId: ids.organization, spaceId }
    await provider.listPages(input)
    capturePlan = true
    pageQuery = null
    const tree = await meter.measure(() => provider.listPages(input))
    capturePlan = false
    assert.equal(tree.value.length, pages)
    assert.ok(tree.value.every((page) => page.latestVersion?.body === null))
    const disclosure = await meter.measure(() => access.filterReadablePages(viewer, tree.value, true))
    assert.equal(disclosure.value.filter(Boolean).length, pages)
    report.fixture.rows.push({ spaceId, pages, published: publishedIds.length,
      draft: pages - publishedIds.length, revisionsPerPage: revisions, versions: pages * revisions })
    report.samples.push({ pages, revisionsPerPage: revisions, n: 1,
      tree: tree.measurement, disclosure: disclosure.measurement,
      providerResultBytes: Buffer.byteLength(JSON.stringify(tree.value)),
      returnedVersionBodies: tree.value.reduce((count, page) => count + [page.latestVersion, page.publishedVersion]
        .filter((version) => typeof version?.body === 'string').length, 0) })
    if (pageQuery) {
      // pg preserves PostgreSQL's contextual parameter inference here. Replaying
      // ORM UUID bindings through Prisma's raw-string API changes them to text.
      const plan = await plans.query(`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${pageQuery.sql}`, pageQuery.params)
      report.plans.push({ pages, revisions, query: 'native listPages page selection', plan: plan.rows })
    }
    console.log(`interface-performance database: ${pages} pages/${revisions} revisions counted`)
  }
} finally {
  await mkdir(values.evidence, { recursive: true })
  await writeFile(resolve(values.evidence, 'database.json'), `${JSON.stringify(report, null, 2)}\n`)
  await prisma.$disconnect()
  await plans.end()
}
