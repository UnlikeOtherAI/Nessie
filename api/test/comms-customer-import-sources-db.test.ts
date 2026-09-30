import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import { resolveTaskSetDocumentSource } from '@nessie/knowledge'
import { CommsCustomerImportBatchSchema } from '@nessie/schemas'
import { createCustomerImport, previewCustomerImport, mapCustomerImport, confirmCustomerImport } from '../src/services/comms/customer-import/preparation.js'
import { readCustomerImport } from '../src/services/comms/customer-import/view.js'
import { executeCustomerImportPage } from '../src/services/comms/customer-import/execution.js'
import { listCustomerImportSources } from '../src/services/comms/customer-import/sources.js'
import { registerCommsCustomerImportRoutes } from '../src/routes/comms/customer-imports.js'
import { registerCommsCustomerReadRoutes } from '../src/routes/comms/customer-read.js'
import { CustomerProviderError } from '../src/services/comms/customer-provider.js'
import type { RouteDeps } from '../src/routes/types.js'
import { dbFixture, errorCode, gate } from './comms-customer-import-db-fixture.js'
import { mappings } from './comms-customer-import-values.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('saved native source visibly pins exact version/save time; progress and pages reauthorize metadata without rereading bytes', async (t) => {
  const f = await dbFixture(t), source = await f.document(true)
  let batch = await createCustomerImport(f.deps, f.actor, { teamId: f.team.id, destinationConfirmed: true,
    source: { kind: 'document', pageId: source.page.id, versionId: source.version.id } })
  assert.equal(batch.source.versionId, source.version.id); assert.equal(batch.source.native, true)
  assert.equal(batch.source.savedAt, '2026-09-29T10:00:00.000Z'); assert.equal(f.sourceReads(), 1)
  await readCustomerImport(f.deps, f.actor, batch.id)
  await previewCustomerImport(f.deps, f.actor, batch.id, { sheet: batch.sheets[0]!.name, headerRow: 1 })
  await mapCustomerImport(f.deps, f.actor, batch.id, mappings)
  batch = await confirmCustomerImport(f.deps, f.actor, batch.id)
  assert.equal(f.sourceReads(), 1)
  const taskSet = await resolveTaskSetDocumentSource(await f.deps.source.accessFor(f.actor), {
    kind: 'document', pageId: source.page.id, versionId: source.version.id, format: 'csv', selection: {},
  })
  assert.deepEqual(Object.keys(taskSet).sort(), ['attachmentId', 'disclosure'])
  await f.prisma.knowledgePage.update({ where: { id: source.page.id }, data: { deletedAt: new Date() } })
  await assert.rejects(executeCustomerImportPage(f.deps, f.actor, batch.id, batch.mappingHash!), errorCode('IMPORT_SOURCE_UNAVAILABLE'))
  assert.equal(f.writes.length, 0); assert.equal(f.sourceReads(), 1)
})

dbTest('mismatched version ids and changed immutable attachment metadata fail closed', async (t) => {
  const f = await dbFixture(t), source = await f.document()
  await assert.rejects(createCustomerImport(f.deps, f.actor, { teamId: f.team.id, destinationConfirmed: true,
    source: { kind: 'document', pageId: source.page.id, versionId: randomUUID() } }), errorCode('IMPORT_SOURCE_UNAVAILABLE'))
  const batch = await createCustomerImport(f.deps, f.actor, { teamId: f.team.id, destinationConfirmed: true,
    source: { kind: 'document', pageId: source.page.id, versionId: source.version.id } })
  await f.prisma.attachment.update({ where: { id: source.attachment.id }, data: { storageKey: 'changed-object-key' } })
  await assert.rejects(readCustomerImport(f.deps, f.actor, batch.id), errorCode('IMPORT_SOURCE_CHANGED'))
  assert.equal(f.sourceReads(), 1)
})

dbTest('source revocation during read-only duplicate checking prevents the following outbound write', async (t) => {
  const f = await dbFixture(t), source = await f.document(), entered = gate(), release = gate()
  let batch = await createCustomerImport(f.deps, f.actor, { teamId: f.team.id, destinationConfirmed: true,
    source: { kind: 'document', pageId: source.page.id, versionId: source.version.id } })
  await previewCustomerImport(f.deps, f.actor, batch.id, { sheet: batch.sheets[0]!.name, headerRow: 1 })
  await mapCustomerImport(f.deps, f.actor, batch.id, mappings)
  batch = await confirmCustomerImport(f.deps, f.actor, batch.id)
  f.provider.findByIdentity = async () => { entered.resolve(); await release.promise; return [] }
  const execution = executeCustomerImportPage(f.deps, f.actor, batch.id, batch.mappingHash!)
  await entered.promise
  await f.prisma.knowledgePage.update({ where: { id: source.page.id }, data: { deletedAt: new Date() } })
  release.resolve()
  await assert.rejects(execution, errorCode('IMPORT_SOURCE_UNAVAILABLE'))
  assert.equal(f.writes.length, 0)
  const receipt = await f.prisma.commsCustomerImportRow.findUniqueOrThrow({ where: { batchId_ordinal: { batchId: batch.id, ordinal: 2 } } })
  assert.equal(receipt.outcome, 'checking'); assert.equal(receipt.startedAt, null)
})

dbTest('entitled private-derived saved content is refused before bytes/model processing while an ordinary original can be imported', async (t) => {
  const f = await dbFixture(t), source = await f.document()
  await f.prisma.knowledgePageVersionBasisScope.create({ data: { versionId: source.version.id, organizationId: f.org.id,
    scopeType: 'project', scopeId: f.project.id } })
  let modelCalls = 0
  f.deps.modelClient = { chatJson: async () => { modelCalls++; throw new Error('must not process source') } }
  await assert.rejects(createCustomerImport(f.deps, f.actor, { teamId: f.team.id, destinationConfirmed: true,
    source: { kind: 'document', pageId: source.page.id, versionId: source.version.id } }), errorCode('IMPORT_DISCLOSURE_WIDENING'))
  assert.equal(f.sourceReads(), 0); assert.equal(modelCalls, 0); assert.equal(f.writes.length, 0)
  await f.prisma.knowledgePageVersionBasisScope.deleteMany({ where: { versionId: source.version.id } })
  const batch = await createCustomerImport(f.deps, f.actor, { teamId: f.team.id, destinationConfirmed: true,
    source: { kind: 'document', pageId: source.page.id, versionId: source.version.id } })
  assert.equal(batch.state, 'source'); assert.equal(f.sourceReads(), 1)
})

dbTest('source listing is entitlement-based and deterministic cursor avoids hidden/title disclosure', async (t) => {
  const f = await dbFixture(t), source = await f.document()
  const invisible = await f.document()
  await f.prisma.knowledgeSpace.update({ where: { id: invisible.space.id }, data: {
    visibility: 'private', createdBy: randomUUID(),
  } })
  const list = await listCustomerImportSources(f.deps.source, f.actor)
  assert.deepEqual(list.sources.map((row) => row.pageId), [source.page.id]); assert.equal(list.nextCursor, null)
  assert.equal(f.sourceReads(), 0)
  // Cursor progression is over scoped candidates, including hidden rows; it
  // cannot silently cap an entitled person's source directory at 200 entries.
  const pageIds = Array.from({ length: 201 }, () => randomUUID()).sort()
  await f.prisma.knowledgePage.createMany({ data: pageIds.map((id) => ({ id, spaceId: source.space.id, organizationId: f.org.id,
    projectId: f.project.id, kind: 'file', title: 'Directory fixture', createdBy: f.actor.actor.actorId })) })
  const first = await listCustomerImportSources(f.deps.source, f.actor)
  assert.ok(first.nextCursor)
  const remainingId = pageIds.find((id) => id > first.nextCursor!)!
  assert.ok(remainingId)
  await f.prisma.knowledgePageVersion.create({ data: { pageId: remainingId, versionNumber: 1,
    attachmentId: source.attachment.id, authorType: 'user', authorId: f.actor.actor.actorId } })
  await f.prisma.knowledgePage.delete({ where: { id: first.nextCursor! } })
  const next = await listCustomerImportSources(f.deps.source, f.actor, undefined, first.nextCursor!)
  assert.equal(next.nextCursor, null)
  assert.ok(next.sources.some((row) => row.pageId === remainingId))
  assert.ok(!first.sources.some((row) => row.pageId === invisible.page.id))
  assert.ok(!next.sources.some((row) => row.pageId === invisible.page.id))
})

dbTest('REST validates schemas/origin and GET stays read-only; field permission failure cannot hide base customer detail', async (t) => {
  const f = await dbFixture(t), app = Fastify()
  t.after(() => app.close())
  const deps = { prisma: f.prisma, encryptionKeyRing: f.deps.encryption, sharedModelClient: null,
    requireActorContext: () => f.actor, requireUserActor: () => true,
    parseHeaderValue: (value) => value, isJsonContentType: () => true,
    allowedCorsOrigins: new Set(['https://app.example.test']),
    config: { mode: 'local', integrations: { deepCrmMcpUrl: 'https://deepcrm.example.test/mcp' } },
  } as unknown as RouteDeps
  registerCommsCustomerImportRoutes(app, deps, f.deps)
  registerCommsCustomerReadRoutes(app, deps, async () => f.provider)
  const headers = { origin: 'https://app.example.test' }
  const denied = await app.inject({ method: 'POST', url: '/api/comms/customer-imports', payload: f.upload('Name,Email\nAlice,a@example.test'), headers: { origin: 'https://evil.example.test' } })
  assert.equal(denied.statusCode, 403)
  const created = await app.inject({ method: 'POST', url: '/api/comms/customer-imports', payload: f.upload('Name,Email\nAlice,a@example.test'), headers })
  assert.equal(created.statusCode, 201)
  const batch = CommsCustomerImportBatchSchema.parse(created.json().data)
  const progress = await app.inject({ method: 'GET', url: `/api/comms/customer-imports/${batch.id}` })
  assert.equal(progress.statusCode, 200); assert.equal(f.writes.length, 0)
  const cancel = await app.inject({ method: 'POST', url: `/api/comms/customer-imports/${batch.id}/cancel`, headers, payload: {} })
  assert.equal(cancel.statusCode, 200); assert.equal(cancel.json().data.state, 'cancelled')
  const path = `/api/comms/customers/deepcrm/${f.team.externalTeamId}/record-1`
  f.provider.import!.readFields = async () => { throw new CustomerProviderError('UNAUTHORIZED', 'Live fields require CRM property-read permission.') }
  const detail = await app.inject({ method: 'GET', url: path })
  assert.equal(detail.statusCode, 200); assert.equal(detail.json().data.displayName, 'Fixture')
  const fields = await app.inject({ method: 'GET', url: `${path}/fields` })
  assert.equal(fields.statusCode, 403); assert.equal(fields.json().error.code, 'CRM_UNAUTHORIZED')
})
