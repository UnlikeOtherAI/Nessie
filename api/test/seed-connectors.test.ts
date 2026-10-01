import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'

import { DEEPCRM_CATALOG_ID, DeepCrmMcpUrlSchema, PUBLIC_CONNECTOR_MANIFEST_DIGEST,
  PUBLIC_CONNECTOR_MANIFEST_VERSION, readPublicConnectorManifest } from '@nessie/config'

// Pure byte/configuration checks. Actual installation authority is tested against the five restricted logins.
test('the native manifest contains exactly the reserved connector identities and complete system ownership', () => {
  const manifest = readPublicConnectorManifest()
  assert.equal(manifest.version, PUBLIC_CONNECTOR_MANIFEST_VERSION)
  assert.deepEqual(manifest.connectors.map((row) => row.id), [
    'b0c7e6d2-7e2a-4f1a-9c3e-000000000001', 'b0c7e6d2-7e2a-4f1a-9c3e-000000000002', DEEPCRM_CATALOG_ID,
  ])
  for (const row of manifest.connectors) {
    assert.equal(row.organization_id, null)
    assert.equal(row.team_id, null)
    assert.equal(row.owner_user_id, null)
    assert.equal(row.reviewed_by, null)
    assert.equal(row.created_by, '00000000-0000-0000-0000-000000000000')
    assert.equal(row.data_kind, 'PLATFORM_DESCRIPTOR')
    assert.equal(row.status, 'published')
    assert.equal(row.visibility, 'public')
  }
  assert.equal(createHash('sha256').update(JSON.stringify(manifest)).digest('hex'), PUBLIC_CONNECTOR_MANIFEST_DIGEST)
})

test('the complete DeepCRM seed pins its stateless transport and curation without a product or person mirror', () => {
  const manifest = readPublicConnectorManifest()
  const deepCrm = manifest.connectors.find((row) => row.id === DEEPCRM_CATALOG_ID)!
  assert.deepEqual(deepCrm.default_transport_config,
    { transport: 'http', url: '$APPROVED_DEEPCRM_MCP_URL', statelessMcp: true })
  assert.deepEqual(deepCrm.categories, ['crm_sales'])
  assert.equal(deepCrm.slug, 'deep-crm')
  assert.equal(deepCrm.trust_level, 'nessie')
  assert.equal(deepCrm.featured, false)
  assert.equal('integratedProduct' in deepCrm, false)
  deepCrm.name = 'mutated-copy'
  assert.equal(readPublicConnectorManifest().connectors.at(-1)!.name, 'deep-crm')
})

test('deployment endpoint validation refuses credential-bearing, insecure and ambiguous endpoint forms', () => {
  assert.equal(DeepCrmMcpUrlSchema.parse('https://api.deepcrm.live/mcp'), 'https://api.deepcrm.live/mcp')
  for (const endpoint of ['http://api.deepcrm.live/mcp', 'https://person:secret@api.deepcrm.live/mcp',
    'https://api.deepcrm.live/mcp?secret=hidden', 'https://api.deepcrm.live/mcp#token',
    'https://api.deepcrm.live/another-path']) assert.equal(DeepCrmMcpUrlSchema.safeParse(endpoint).success, false)
})
