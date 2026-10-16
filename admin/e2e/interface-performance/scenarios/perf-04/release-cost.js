import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { hostname } from 'node:os'
import { isAbsolute, relative, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { createNativeKnowledgeProvider } from '../../../../../packages/knowledge/src/native-provider.ts'
import { reviewProjectBodyDisclosure, shareProjectBodyDisclosure } from '../../../../../packages/knowledge/src/project-body-disclosure.ts'
import { createDirectoryMeasurement } from '../../../../../packages/knowledge/test/support/directory-measurement.ts'
import { createDisclosureFixtureScope, seed } from '../../../../../api/test/disclosure-read-fixtures.ts'
import { loadFrozenReleaseAlgorithm } from './frozen-release-algorithm.js'

const repoRoot = fileURLToPath(new URL('../../../../../', import.meta.url))
const facts = read => ({ queryCount: read.measurement.queries.length,
  bodyRows: read.measurement.bodyReads.length,
  bodyBytes: read.measurement.bodyReads.reduce((sum, row) => sum + row.bytes, 0),
  materializedRows: read.measurement.operations.reduce((sum, row) => sum + row.rows, 0),
  materializedBytes: read.measurement.operations.reduce((sum, row) => sum + row.resultBytes, 0),
  responseBytes: Buffer.byteLength(JSON.stringify(read.value)), operations: read.measurement.operations })

/** Relevant all-released fixtures, not the unrelated ordinary-page baseline. */
export const evaluateReleasedCaptionCost = async ({ evidence }) => {
  assert.ok(!process.env.CI)
  assert.equal(new URL(process.env.DATABASE_URL).pathname.slice(1), 'nessie_interface_perf_20261016_04')
  assert.ok(evidence && isAbsolute(evidence) && relative(repoRoot, evidence).startsWith('..')
    && !evidence.replaceAll('\\', '/').includes('/.worktrees/'))
  const meter = createDirectoryMeasurement()
  const { prisma } = meter
  const scope = createDisclosureFixtureScope(prisma)
  const report = { host: hostname(), revision: execFileSync('git', ['rev-parse', 'HEAD'],
    { cwd: repoRoot, encoding: 'utf8', windowsHide: true }).trim(), proof: 'released-caption-algorithm-cost', frozen: null,
    n: 1, cells: [], failure: null, cleanupFailures: [], limitations: [
      'Prepared local viewer; no authenticated HTTP or live UOA latency claim.',
      'N1 structural work and actual materialized bodies only; timings are not acceptance samples.',
      'Current canonical publisher/grant/source authority is deliberately shared by both algorithms.',
    ] }
  let primaryError
  try {
    const frozen = await loadFrozenReleaseAlgorithm()
    report.frozen = frozen.provenance
    const fixture = await seed(prisma, randomUUID(), scope)
    await prisma.project.update({ where: { id: fixture.projectId }, data: { teamId: fixture.teamId } })
    for (const userId of [fixture.insiderId, fixture.outsiderId]) {
      await prisma.teamMember.create({ data: { teamId: fixture.teamId, userId } })
      await prisma.projectMember.create({ data: { projectId: fixture.projectId, userId } })
    }
    const viewer = { kind: 'user', userId: fixture.outsiderId, teamId: fixture.teamId,
      scopes: [{ scopeType: 'project', scopeId: fixture.projectId }] }
    const grantor = { organizationId: fixture.organizationId, teamId: fixture.teamId, userId: fixture.insiderId }
    for (const [exceptions, revisions] of [[1, 1], [4, 1], [4, 20]]) {
      const space = await prisma.knowledgeSpace.create({ data: { organizationId: fixture.organizationId,
        projectId: fixture.projectId, name: `Released ${exceptions}/${revisions}`, createdBy: fixture.insiderId } })
      const expected = []
      for (let index = 0; index < exceptions; index += 1) {
        const caption = `Reviewed publication ${index}`
        const page = await prisma.knowledgePage.create({ data: { organizationId: fixture.organizationId,
          projectId: fixture.projectId, spaceId: space.id, createdBy: fixture.insiderId, title: 'Hidden draft metadata' } })
        let publication
        for (let number = 1; number <= revisions; number += 1) {
          const version = await prisma.knowledgePageVersion.create({ data: { pageId: page.id, versionNumber: number,
            body: number === 1 ? `<p>${caption}</p><p>${'safe publication '.repeat(2048)}</p>`
              : '<p>Restricted later draft</p>'.repeat(100),
            authorType: 'user', authorId: fixture.insiderId, basisScopes: { create: {
              organizationId: fixture.organizationId, scopeType: 'user', scopeId: fixture.insiderId } } } })
          if (number === 1) publication = version
        }
        await prisma.knowledgePage.update({ where: { id: page.id }, data: {
          publishedVersionId: publication.id, status: 'published' } })
        const review = await reviewProjectBodyDisclosure(prisma, { ...grantor, pageId: page.id })
        await shareProjectBodyDisclosure(prisma, { ...grantor, pageId: page.id, versionId: review.versionId,
          projectId: review.projectId, contentHash: review.contentHash, basisHash: review.basisHash })
        expected.push({ id: page.id, title: caption })
      }
      const input = { organizationId: fixture.organizationId, spaceId: space.id, disclosureViewer: viewer }
      const oldProvider = frozen.createProvider(prisma)
      const baseline = await meter.measure(async () => {
        const rows = await oldProvider.listPages(input)
        return (await Promise.all(rows.map(row => frozen.readable(oldProvider, row, viewer))))
          .filter(row => row !== null)
      })
      const candidate = await meter.measure(() => createNativeKnowledgeProvider(prisma).listPageSummaries(input))
      const visible = rows => rows.map(row => ({ id: row.id, title: row.title }))
        .sort((a, b) => a.id.localeCompare(b.id))
      assert.deepEqual(visible(baseline.value), visible(expected))
      assert.deepEqual(visible(candidate.value), visible(expected))
      assert.equal(candidate.measurement.bodyReads.length, exceptions)
      assert.ok(candidate.value.every(page => page.publishedReadOnly && page.latestVersion.body === null
        && page.publishedVersion.body === null && page.summary === null && page.metadata === null))
      report.cells.push({ exceptions, revisionsPerPage: revisions,
        baseline: facts(baseline), candidate: facts(candidate) })
      console.log(`PERF04 release cost ${exceptions}/${revisions}: ${baseline.measurement.queries.length}`
        + ` -> ${candidate.measurement.queries.length} queries, ${baseline.measurement.bodyReads.length}`
        + ` -> ${candidate.measurement.bodyReads.length} body rows`)
    }
  } catch (error) {
    primaryError = error
    report.failure = { name: error.name, code: error.code ?? null }
  } finally {
    try { await scope.cleanup() }
    catch (error) { report.cleanupFailures.push({ phase: 'fixture', name: error.name, code: error.code ?? null }) }
    try { await meter.disconnect() }
    catch (error) { report.cleanupFailures.push({ phase: 'disconnect', name: error.name, code: error.code ?? null }) }
    try {
      await mkdir(evidence, { recursive: true })
      await writeFile(resolve(evidence, 'release-cost.json'), `${JSON.stringify(report, null, 2)}\n`)
    } catch (error) {
      report.cleanupFailures.push({ phase: 'persist', name: error.name, code: error.code ?? null })
      console.error(JSON.stringify(report))
    }
  }
  if (report.failure) throw primaryError
  assert.deepEqual(report.cleanupFailures, [])
  return report
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { values } = parseArgs({ options: { evidence: { type: 'string' } } })
  try { await evaluateReleasedCaptionCost(values) }
  catch (error) {
    console.error(JSON.stringify({ proof: 'released-caption-cost-failed', name: error.name, code: error.code ?? null }))
    process.exitCode = 1
  }
}
