import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { Prisma } from '@prisma/client'
import { KnowledgePageSummarySchema } from '@nessie/schemas'
import { createNativeKnowledgeProvider } from '../src/native-provider.js'
import { createDirectoryMeasurement } from './support/directory-measurement.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
const body = 'Synthetic document revision. '.repeat(100)

dbTest('ordinary summary scale retains every row without materializing version text at 1/20 revisions', async t => {
  const meter = createDirectoryMeasurement()
  const { prisma } = meter
  const organization = await prisma.organization.create({ data: { name: `summary-scale-${randomUUID()}` } })
  t.after(async () => {
    await prisma.organization.delete({ where: { id: organization.id } })
    await meter.disconnect()
  })
  const project = await prisma.project.create({ data: { organizationId: organization.id, name: 'Scale' } })
  const provider = createNativeKnowledgeProvider(prisma)
  const queryCounts: number[] = []
  const oneRevision = new Map<number, { rows: number; bytes: number }>()
  for (const pageCount of [100, 1000]) for (const revisions of [1, 20]) {
    await t.test(`${pageCount} pages with ${revisions} revisions`, async child => {
      const space = await prisma.knowledgeSpace.create({ data: { organizationId: organization.id,
        projectId: project.id, name: `Scale ${pageCount}/${revisions}`, createdBy: 'fixture' } })
      const pages = Array.from({ length: pageCount }, (_, position) => ({ id: randomUUID(), position,
        organizationId: organization.id, projectId: project.id, spaceId: space.id,
        title: `Page ${String(position).padStart(4, '0')}`, createdBy: 'fixture' }))
      await prisma.knowledgePage.createMany({ data: pages })
      for (let offset = 0; offset < pages.length; offset += 50) {
        await prisma.knowledgePageVersion.createMany({ data: pages.slice(offset, offset + 50).flatMap(page =>
          Array.from({ length: revisions }, (_, index) => ({ pageId: page.id, versionNumber: index + 1,
            body, changeComment: 'Version comments are not directory text', authorType: 'user' as const,
            authorId: 'fixture' }))) })
      }
      const publishedIds = pages.filter((_, index) => index % 2 === 0).map(page => page.id)
      await prisma.$executeRaw(Prisma.sql`UPDATE knowledge_pages p
        SET published_version_id = v.id, status = 'published'
        FROM knowledge_page_versions v
        WHERE v.page_id = p.id AND v.version_number = 1 AND p.id = ANY(${publishedIds}::uuid[])`)
      const { value, measurement } = await meter.measure(() => provider.listPageSummaries({
        organizationId: organization.id, spaceId: space.id,
        disclosureViewer: { kind: 'user', userId: randomUUID(), scopes: [] },
      }))
      assert.equal(value.length, pageCount)
      assert.deepEqual(new Set(value.map(page => page.id)), new Set(pages.map(page => page.id)))
      assert.deepEqual(measurement.bodyReads, [], 'ordinary ORM results must contain no version text')
      const historyReads = measurement.operations.filter(op => op.model === 'KnowledgePageVersion'
        && op.operation === 'findMany')
      assert.equal(historyReads.length, 1, 'one authority-carrying history batch replaces per-page reads')
      assert.equal(historyReads[0]?.rows, 0, 'empty authority metadata must not materialize historical revisions')
      const materialized = { rows: measurement.operations.reduce((sum, op) => sum + op.rows, 0),
        bytes: measurement.operations.reduce((sum, op) => sum + op.resultBytes, 0) }
      if (revisions === 1) oneRevision.set(pageCount, materialized)
      else {
        const reference = oneRevision.get(pageCount)
        assert.ok(reference)
        assert.equal(materialized.rows, reference.rows, 'empty revisions cannot increase application rows')
        assert.ok(materialized.bytes < reference.bytes * 1.01,
          'revision-number digits may change; unrestricted history must not materially increase application bytes')
      }
      const wire = value.map(page => KnowledgePageSummarySchema.parse({ ...page,
        sourceRef: `fixture:${page.id}`, visibilityReason: 'fixture', policyChainTrace: [] }))
      for (const page of wire) for (const version of [page.latestVersion, page.publishedVersion]) {
        assert.equal(version?.body ?? null, null)
        assert.equal(version?.bodyRef ?? null, null)
        assert.equal(version?.changeComment ?? null, null)
      }
      assert.equal(JSON.stringify(wire).includes(body), false)
      queryCounts.push(measurement.queries.length)
      child.diagnostic(JSON.stringify({ proof: 'real-postgres-prisma-result-count', n: 1,
        pages: pageCount, revisionsPerPage: revisions, versionRows: pageCount * revisions,
        queryCount: measurement.queries.length,
        historicalAuthorityRows: historyReads[0]?.rows,
        materializedResultRows: materialized.rows, materializedResultBytes: materialized.bytes,
        responseBytes: Buffer.byteLength(JSON.stringify(wire)), selectedBodyRows: 0, selectedBodyBytes: 0,
        operations: measurement.operations,
        limitations: 'N1 count sample; Prisma result bytes are JSON bytes, not PostgreSQL protocol or scan bytes.' }))
    })
  }
  assert.equal(new Set(queryCounts).size, 1, 'page/revision scale must not grow round trips for these same row kinds')
})
