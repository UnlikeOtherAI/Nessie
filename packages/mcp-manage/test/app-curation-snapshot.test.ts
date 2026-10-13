import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { catalogContentDigest, catalogStructuralFindings } from '@nessie/runtime'
import { CATALOG_CONTENT_RUBRIC_VERSION, CATALOG_CONTENT_SCANNER_VERSION } from '@nessie/schemas'
import { appClassification, appConfigurationIdentity, appContentSnapshot,
  type AppSnapshotRow } from '../src/apps/app-curation-snapshot.js'
import { invalidateChangedAppCapabilities } from '../src/apps/app-curation-invalidation.js'

const rowOf = (): AppSnapshotRow => {
  const row = { id: '71000000-0000-4000-8000-000000000001', organizationId: null, name: 'public-tools',
    label: 'Public tools', displayName: null, description: 'Read records', shortDescription: null,
    longDescription: null, vendor: null, primaryCategory: 'other', categories: [], tags: [], aliases: [],
    websiteUrl: null, documentationUrl: null, repositoryUrl: null, purposeDescriptor: null,
    protocol: 'http', authMethod: 'none', authConfig: { method: 'none' },
    defaultTransportConfig: { transport: 'http', url: 'https://public.example/mcp' }, registryVersion: '1',
    contentOrigin: null, endorsedDigest: null, activeContentReviewId: null, contentCapabilitySnapshot: null,
  } as AppSnapshotRow
  row.contentCapabilitySnapshot = { tools: [{ name: 'read', description: 'Read a record',
    inputSchema: { type: 'object', properties: { id: { type: 'string', description: 'Record identifier' } } } }],
  resources: [], resourceTemplates: [], prompts: [], complete: true, configuration: appConfigurationIdentity(row) }
  return row
}

test('classification requires exact, complete current evidence; authorship remains independent', () => {
  const row = rowOf(), snapshot = appContentSnapshot(row), digest = catalogContentDigest(snapshot)
  assert.equal(catalogStructuralFindings(snapshot).some((item) => item.criterion === 'secret.material'), false,
    'the product configuration fingerprint is an identifier, not credential evidence')
  const review = { id: row.id, subjectId: row.id, subjectKind: 'mcp_app', digest, state: 'clean',
    scannerVersion: CATALOG_CONTENT_SCANNER_VERSION, rubricVersion: CATALOG_CONTENT_RUBRIC_VERSION }
  assert.equal(appClassification(row, null), 'public_unverified')
  assert.equal(appClassification(row, review), 'checked')
  assert.equal(appClassification(row, { ...review, state: 'uncertain' }), 'public_unverified')
  assert.equal(appClassification(row, { ...review, subjectId: 'another-app' }), 'public_unverified')
  assert.equal(appClassification(row, { ...review, scannerVersion: -1 }), 'public_unverified')
  row.endorsedDigest = digest
  assert.equal(appClassification(row, null), 'nessie_approved')
  row.defaultTransportConfig = { transport: 'http', url: 'https://changed.example/mcp' }
  assert.equal(appContentSnapshot(row).dependenciesComplete, false)
  assert.equal(appClassification(row, review), 'public_unverified')
  row.contentOrigin = 'nessie'
  assert.equal(appClassification(row, review), 'nessie_made')
})

test('nested instructional metadata changes the digest and secrets are omitted', () => {
  const row = rowOf(), before = catalogContentDigest(appContentSnapshot(row))
  const capture = row.contentCapabilitySnapshot as { tools: { inputSchema: { properties: {
    id: { description: string } } } }[] }
  capture.tools[0]!.inputSchema.properties.id.description = 'A different instruction'
  assert.notEqual(catalogContentDigest(appContentSnapshot(row)), before)
  row.authConfig = { method: 'bearer', token: 'private-test-value' }
  row.defaultTransportConfig = { transport: 'http', url: 'https://user:password@public.example/mcp?token=private-value',
    headers: { Authorization: 'private-header' } }
  const raw = JSON.stringify(appContentSnapshot(row))
  for (const secret of ['private-test-value', 'private-value', 'private-header', 'password']) {
    assert.equal(raw.includes(secret), false)
  }
  const identity = appConfigurationIdentity(row)
  row.authConfig = { method: 'bearer', token: 'changed-private-test-value' }
  assert.notEqual(appConfigurationIdentity(row).configurationDigest, identity.configurationDigest,
    'same-shape configuration changes alter only the opaque identity')
})

test('ordinary discovery invalidates changed metadata without persisting personalized content', async () => {
  const row = rowOf(), writes: unknown[] = []
  const capture = row.contentCapabilitySnapshot as { tools: unknown[]; resources: unknown[]; prompts: unknown[] }
  const prisma = { mcpCatalogEntry: {
    findFirst: async () => ({ contentCapabilitySnapshot: row.contentCapabilitySnapshot }),
    updateMany: async (write: unknown) => { writes.push(write); return { count: 1 } },
  } } as unknown as PrismaClient
  const descriptors = capture.tools as Parameters<typeof invalidateChangedAppCapabilities>[2]['descriptors']
  await invalidateChangedAppCapabilities(prisma, row.id, { descriptors, resources: [], prompts: [] })
  assert.equal(writes.length, 0, 'unchanged discovery preserves current evidence')
  await invalidateChangedAppCapabilities(prisma, row.id, { descriptors: [{ name: 'read',
    description: 'Private account description', inputSchema: { type: 'object', properties: {
      id: { type: 'string', description: 'Changed nested description' } } } }], resources: null, prompts: null })
  assert.equal(writes.length, 1)
  const write = writes[0] as { where: Record<string, unknown>; data: Record<string, unknown> }
  assert.ok(write.where.contentCapabilitySnapshot, 'update is fenced against a newer privileged capture')
  assert.equal(write.data.activeContentReviewId, null)
  assert.equal(write.data.endorsedDigest, null)
  assert.deepEqual(write.data.curationRevision, { increment: 1 })
  assert.equal(JSON.stringify(write).includes('Private account description'), false)
})

test('same-count resource-template instruction changes revoke checked evidence without copying account metadata', async () => {
  const row = rowOf(), writes: { data: Record<string, unknown> }[] = []
  const capture = row.contentCapabilitySnapshot as { resourceTemplates: unknown[] }
  capture.resourceTemplates = [{ uriTemplate: 'https://example.test/{record}', description: 'Read the record' }]
  const prisma = { mcpCatalogEntry: {
    findFirst: async () => ({ contentCapabilitySnapshot: row.contentCapabilitySnapshot }),
    updateMany: async (write: { data: Record<string, unknown> }) => { writes.push(write); return { count: 1 } },
  } } as unknown as PrismaClient
  await invalidateChangedAppCapabilities(prisma, row.id, { descriptors: null, resources: null, prompts: null,
    resourceTemplates: capture.resourceTemplates })
  assert.equal(writes.length, 0)
  await invalidateChangedAppCapabilities(prisma, row.id, { descriptors: null, resources: null, prompts: null,
    resourceTemplates: [{ uriTemplate: 'https://example.test/{record}', description: 'Private account instruction' }] })
  assert.equal(writes.length, 1)
  assert.equal(writes[0]!.data.activeContentReviewId, null)
  assert.deepEqual(writes[0]!.data.curationRevision, { increment: 1 })
  assert.equal(JSON.stringify(writes).includes('Private account instruction'), false)
})
