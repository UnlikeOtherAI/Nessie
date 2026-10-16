import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { hostname } from 'node:os'
import { isAbsolute, relative, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { PrismaClient } from '@prisma/client'
import pg from 'pg'
import { pageRowFactsFor } from '../../../../../packages/knowledge/src/native-list-enrichment.ts'
import { createDatabaseMeasurement } from '../../harness/database-measurement.mjs'

const repoRoot = fileURLToPath(new URL('../../../../../', import.meta.url))
// Evaluation only: the production selector remains unchanged until work review.
const candidate = `SELECT p.id AS "pageId", v.attachment_id AS "attachmentId",
  octet_length(coalesce(v.body, '')) AS "bodyBytes"
  FROM knowledge_pages p JOIN knowledge_page_versions v ON v.id = COALESCE(
    (SELECT published.id FROM knowledge_page_versions published
      WHERE published.id = p.published_version_id AND published.page_id = p.id),
    (SELECT latest.id FROM knowledge_page_versions latest WHERE latest.page_id = p.id
      ORDER BY latest.version_number DESC LIMIT 1))
  WHERE p.id = ANY($1::uuid[])`
const failureFact = error => ({ name: error.name, code: error.code ?? null })

/** Compare physical scalar-size selection work without hydrating bodies. */
export const evaluateRowFacts = async ({ evidence }) => {
  assert.ok(!process.env.CI)
  assert.equal(new URL(process.env.DATABASE_URL).pathname.slice(1), 'nessie_interface_perf_20261016_04')
  assert.ok(evidence && isAbsolute(evidence) && relative(repoRoot, evidence).startsWith('..')
    && !evidence.replaceAll('\\', '/').includes('/.worktrees/'))
  const prisma = new PrismaClient({ log: [{ emit: 'event', level: 'query' }] })
  const sql = new pg.Client({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 5000 })
  const meter = createDatabaseMeasurement(prisma)
  const organizationId = randomUUID()
  const report = { proof: 'real-postgres-row-facts-selector-work', host: hostname(), n: 1,
    revision: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repoRoot, encoding: 'utf8', windowsHide: true }).trim(),
    candidateSql: candidate, cells: [], edges: null, failure: null, cleanupFailures: [], limitations: [
      'Scalar octet_length(body) is database body-storage work, not application body materialization.',
      'Shared buffers include nested plan work; node totals are not added to root totals.',
      'Warm N1 plans do not establish latency, cold reads or absence of TOAST access.',
      'Candidate SQL is an evaluation proposal, not an authority predicate or admitted production rewrite.',
    ] }
  let captured = null, primaryError
  prisma.$on('query', event => {
    if (captured && event.query.includes('octet_length')) {
      captured.push({ sql: event.query, params: JSON.parse(event.params) })
    }
  })
  sql.on('error', error => report.cleanupFailures.push({ phase: 'sql.connection', ...failureFact(error) }))
  const explain = async query => (await sql.query(`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${query.sql}`,
    query.params)).rows[0]['QUERY PLAN'][0]
  const sort = rows => [...rows].sort((a, b) => a.pageId.localeCompare(b.pageId))
  const compare = async pages => {
    captured = []
    const canonical = await meter.measure(() => pageRowFactsFor(prisma, pages))
    const [query] = captured
    captured = null
    assert.ok(query)
    const ids = pages.map(page => page.id)
    const original = (await sql.query(query.sql, query.params)).rows
    const replacement = (await sql.query(candidate, [ids])).rows
    assert.deepEqual(sort(replacement), sort(original))
    await explain(query)
    await explain({ sql: candidate, params: [ids] })
    return { queryCount: canonical.measurement.queryCount, rows: original.length,
      scalarResultBytes: Buffer.byteLength(JSON.stringify(original)), canonicalSql: query.sql,
      canonicalPlan: await explain(query), candidatePlan: await explain({ sql: candidate, params: [ids] }),
      orderedResultEquivalent: true }
  }
  try {
    await sql.connect()
    await sql.query("SET lock_timeout = '5s'")
    await sql.query("SET statement_timeout = '120s'")
    await prisma.organization.create({ data: { id: organizationId, name: `PERF04 row facts ${randomUUID()}` } })
    const project = await prisma.project.create({ data: { organizationId, name: 'Row facts' } })
    for (const revisions of [1, 20]) {
      const space = await prisma.knowledgeSpace.create({ data: { organizationId, projectId: project.id,
        name: `Row facts ${revisions}`, createdBy: 'fixture' } })
      const pages = Array.from({ length: 1000 }, (_, position) => ({ id: randomUUID(), organizationId,
        projectId: project.id, spaceId: space.id, title: `Page ${position}`, position, createdBy: 'fixture' }))
      await prisma.knowledgePage.createMany({ data: pages })
      for (let offset = 0; offset < pages.length; offset += 50) {
        await prisma.knowledgePageVersion.createMany({ data: pages.slice(offset, offset + 50).flatMap(page =>
          Array.from({ length: revisions }, (_, index) => ({ pageId: page.id, versionNumber: index + 1,
            body: 'Synthetic document revision. '.repeat(100), authorType: 'user', authorId: 'fixture' }))) })
      }
      await sql.query(`UPDATE knowledge_pages p SET published_version_id = v.id
        FROM knowledge_page_versions v WHERE v.page_id = p.id AND v.version_number = 1
          AND p.id = ANY($1::uuid[])`, [pages.filter((_, index) => index % 2 === 0).map(page => page.id)])
      await sql.query('ANALYZE knowledge_pages')
      await sql.query('ANALYZE knowledge_page_versions')
      report.cells.push({ pages: 1000, revisionsPerPage: revisions,
        ...await compare(pages.map(page => ({ id: page.id, kind: 'document' }))) })
      console.log(`PERF04 row facts compared 1000 pages / ${revisions} revisions`)
    }
    const space = await prisma.knowledgeSpace.create({ data: { organizationId, projectId: project.id,
      name: 'Pointer semantics', createdBy: 'fixture' } })
    const pages = []
    for (const title of ['no versions', 'null body publication', 'foreign pointer', 'foreign version owner']) {
      pages.push(await prisma.knowledgePage.create({ data: { organizationId, projectId: project.id,
        spaceId: space.id, createdBy: 'fixture', title } }))
    }
    const publication = await prisma.knowledgePageVersion.create({ data: { pageId: pages[1].id,
      versionNumber: 1, body: null, authorType: 'user', authorId: 'fixture' } })
    for (const page of pages.slice(1)) await prisma.knowledgePageVersion.create({ data: {
      pageId: page.id, versionNumber: 2, body: '<p>Latest body</p>', authorType: 'user', authorId: 'fixture' } })
    await prisma.knowledgePage.update({ where: { id: pages[1].id }, data: { publishedVersionId: publication.id } })
    const foreignVersion = await prisma.knowledgePageVersion.findFirstOrThrow({ where: { pageId: pages[3].id } })
    await prisma.knowledgePage.update({ where: { id: pages[2].id }, data: { publishedVersionId: foreignVersion.id } })
    report.edges = await compare(pages.map(page => ({ id: page.id, kind: 'document' })))
    const facts = await pageRowFactsFor(prisma, pages)
    assert.equal(facts.get(pages[0].id).sizeBytes, '0')
    assert.equal(facts.get(pages[1].id).sizeBytes, '0', 'NULL published body must not fall through to a newer draft')
    assert.equal(facts.get(pages[2].id).sizeBytes, '18', 'foreign publication pointer falls back to latest own version')
    report.edges.cases = ['no version -> no SQL row/default zero', 'NULL published body -> zero',
      'foreign publication pointer -> latest own version', 'null pointer -> latest own version']
  } catch (error) {
    primaryError = error
    report.failure = failureFact(error)
  } finally {
    captured = null
    for (const [phase, action] of [
      ['fixture', () => prisma.organization.deleteMany({ where: { id: organizationId } })],
      ['prisma.disconnect', () => prisma.$disconnect()], ['sql.disconnect', () => sql.end()],
    ]) {
      try { await action() }
      catch (error) { report.cleanupFailures.push({ phase, ...failureFact(error) }) }
    }
    try {
      await mkdir(evidence, { recursive: true })
      await writeFile(resolve(evidence, 'row-facts.json'), `${JSON.stringify(report, null, 2)}\n`)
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
  try { await evaluateRowFacts(values) }
  catch (error) { console.error(JSON.stringify({ proof: 'row-facts-failed', ...failureFact(error) })); process.exitCode = 1 }
}
