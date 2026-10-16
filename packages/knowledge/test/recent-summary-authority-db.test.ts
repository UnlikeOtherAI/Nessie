import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { createNativeKnowledgeProvider } from '../src/native-provider.js'
import type { SpaceViewer } from '../src/access.js'
import { createDirectoryMeasurement } from './support/directory-measurement.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('project recency and its strict summary authority keep older-source titles out without body reads', async t => {
  const meter = createDirectoryMeasurement()
  const { prisma } = meter
  const organizationId = randomUUID()
  t.after(async () => {
    try {
      await prisma.$transaction(async tx => {
        await tx.project.updateMany({ where: { organizationId }, data: { teamId: null } })
        await tx.organization.deleteMany({ where: { id: organizationId } })
      })
    } finally { await meter.disconnect() }
  })
  const organization = await prisma.organization.create({ data: {
    id: organizationId, name: `recent-proof-${randomUUID()}` } })
  const project = await prisma.project.create({ data: { organizationId: organization.id, name: 'Recent project' } })
  const team = await prisma.team.create({ data: { projectId: project.id, name: 'Selected team' } })
  await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
  const space = await prisma.knowledgeSpace.create({ data: { organizationId: organization.id,
    projectId: project.id, teamId: team.id, name: 'Recent documents', createdBy: 'fixture-owner' } })
  const readerId = randomUUID()
  const viewer: SpaceViewer = { baseEntitled: true, bypass: false, organizationRole: 'member',
    uoaMembershipVerified: false, userId: readerId, projectIds: new Set([project.id]), visibleAgentIds: new Set(),
    team: { teamId: team.id, projectIds: new Set([project.id]), agentIds: new Set() } }
  const disclosureViewer = { kind: 'user' as const, userId: readerId, teamId: team.id,
    scopes: [{ scopeType: 'project', scopeId: project.id }] }
  const rows = []
  const hiddenSource = randomUUID()
  for (let index = 0; index < 7; index += 1) {
    const page = await prisma.knowledgePage.create({ data: { organizationId: organization.id,
      projectId: project.id, teamId: team.id, spaceId: space.id, title: index === 0 ? 'Secret historical title' : `Recent ${index}`,
      createdBy: 'fixture-owner', updatedAt: new Date(Date.UTC(2026, 9, 16, 12, 0, 7 - index)),
    } })
    await prisma.knowledgePageVersion.create({ data: { pageId: page.id, versionNumber: 1,
      body: '<p>Large historical content</p>'.repeat(1000), authorType: 'user', authorId: 'fixture-owner',
      ...(index === 0 ? { basisScopes: { create: { organizationId: organization.id,
        scopeType: 'channel', scopeId: hiddenSource } } } : {}),
    } })
    await prisma.knowledgePageVersion.create({ data: { pageId: page.id, versionNumber: 2,
      body: '<p>Unrestricted latest cannot erase older source authority</p>',
      authorType: 'user', authorId: 'fixture-owner' } })
    rows.push(page)
  }
  const provider = createNativeKnowledgeProvider(prisma)
  const read = async () => {
    const recent = await provider.listRecentPages({ organizationId: organization.id,
      projectId: project.id, viewer, disclosureViewer, limit: 5 })
    const authorized = await provider.listPageSummaries({ organizationId: organization.id,
      pageIds: recent.map(page => page.id), disclosureViewer,
      publishedProjection: false, includeRowFacts: false })
    const ids = new Set(authorized.map(page => page.id))
    return recent.filter(page => ids.has(page.id))
  }
  const result = await meter.measure(read)
  assert.deepEqual(result.value.map(page => page.id), rows.slice(1, 6).map(page => page.id))
  assert.equal(result.value.some(page => page.title === 'Secret historical title'), false)
  assert.deepEqual(result.measurement.bodyReads, [])
  assert.equal(result.measurement.operations.filter(operation => operation.model === 'KnowledgePageVersion'
    && operation.operation === 'findMany').length, 1, 'one metadata history batch for the bounded recent rows')
  assert.ok(result.measurement.queries.length <= 10, 'recency proof has fixed SQL overhead, not per-row history reads')
  const denied = await meter.measure(() => provider.listPageSummaries({ organizationId: organization.id,
    pageIds: rows.map(page => page.id), disclosureViewer: { kind: 'denied' },
    publishedProjection: false, includeRowFacts: false }))
  assert.deepEqual(denied.value, [])
  assert.equal(denied.measurement.queries.length, 0)
  t.diagnostic(JSON.stringify({ proof: 'real-postgres-project-recency-service-chain', n: 1,
    pages: rows.length, revisionsPerPage: 2, returnedRows: result.value.length,
    queryCount: result.measurement.queries.length, selectedBodyRows: 0, selectedBodyBytes: 0,
    responseBytes: Buffer.byteLength(JSON.stringify(result.value)), operations: result.measurement.operations,
    limitations: 'The same provider chain as recent-pages; prepared viewer, no signed HTTP/admission claim.' }))
})
