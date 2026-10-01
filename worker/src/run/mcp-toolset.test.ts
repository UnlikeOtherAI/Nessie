import assert from 'node:assert/strict'
import test from 'node:test'

import { fingerprintMcpToolDescriptor, isMcpRegistryRowExposed,
  mcpToolDescriptorAnnotationsFromMetadata, type McpRunScopeContext } from '@nessie/mcp-manage'
import { isManagedDeepWaterCatalog } from './deepwater-ledger-transport.js'

// Pure policy facts only. Passing these records never installs Team authority,
// queries content or makes a provider call. Actual execution is tested in
// test/isolation/mcp-{continuation,prepared-tool,toolset-owner}.actual-postgres.test.ts.
const PERSON = '00000000-0000-4000-8000-000000000001'
const OTHER = '00000000-0000-4000-8000-000000000002'
const TEAM = '00000000-0000-4000-8000-000000000003'
const PROJECT = '00000000-0000-4000-8000-000000000004'
const CHANNEL = '00000000-0000-4000-8000-000000000005'
const AGENT = '00000000-0000-4000-8000-000000000006'
const ROW = '00000000-0000-4000-8000-000000000007'
const scope: McpRunScopeContext = { agentKind: 'shared', effectiveUserId: PERSON,
  isPersonalAssistantPresence: false, channelId: CHANNEL, teamId: TEAM, projectId: PROJECT,
  authorizedOrganization: true, accessibleTeamIds: [TEAM], accessibleProjectIds: [PROJECT],
  accessibleChannelIds: [CHANNEL] }
const descriptor = { annotations: {}, name: 'read_current', description: 'Read current status.',
  inputSchema: { type: 'object', properties: { id: { type: 'string' } } },
  outputSchema: { type: 'object', properties: { status: { type: 'string' } } } }
const fingerprint = fingerprintMcpToolDescriptor(descriptor)
const grant = { agentId: AGENT, state: 'allowed', config: { descriptorFingerprint: fingerprint } }
const expose = (input: {
  scopeType?: string
  scopeId?: string
  context?: McpRunScopeContext
  policy?: Record<string, boolean> | null
  metadata?: unknown
  grants?: Array<{ agentId: string | null; state: string; config: unknown }>
  fingerprint?: string
} = {}) => isMcpRegistryRowExposed(input.policy ?? null, ROW,
  { scopeType: input.scopeType ?? 'team', scopeId: input.scopeId ?? TEAM },
  input.context ?? scope, input.metadata ?? { requiresExplicitGrant: true },
  input.grants ?? [], AGENT, input.fingerprint ?? fingerprint)

test('protected operations need a current allowed grant to this exact agent', () => {
  assert.equal(expose(), false)
  assert.equal(expose({ grants: [grant] }), true)
  for (const invalid of [
    { ...grant, agentId: OTHER }, { ...grant, agentId: null },
    { ...grant, state: 'denied' }, { ...grant, config: {} },
    { ...grant, config: { descriptorFingerprint: 'stale' } },
  ]) assert.equal(expose({ grants: [invalid] }), false)
})

for (const changed of [
  { ...descriptor, description: 'Changed after consent.' },
  { ...descriptor, inputSchema: { type: 'object', properties: { id: { type: 'boolean' } } } },
  { ...descriptor, outputSchema: { type: 'object', properties: { status: { type: 'boolean' } } } },
  { ...descriptor, annotations: { destructiveHint: true } },
  { ...descriptor, name: 'different_operation' },
]) {
  test(`a descriptor change requires new consent: ${JSON.stringify(changed)}`, () => {
    assert.equal(expose({ grants: [grant], fingerprint: fingerprintMcpToolDescriptor(changed) }), false)
  })
}

test('descriptor annotations are taken from their persisted structural metadata', () => {
  const metadata = { mcpToolDescriptorAnnotations: { readOnlyHint: true }, providerTitle: 'Presentation' }
  assert.deepEqual(mcpToolDescriptorAnnotationsFromMetadata(metadata), { readOnlyHint: true })
  assert.notEqual(fingerprintMcpToolDescriptor({ ...descriptor,
    annotations: mcpToolDescriptorAnnotationsFromMetadata(metadata) }), fingerprint)
})

test('an explicit deny wins over a current protected or personal connection grant', () => {
  const policy = { [ROW]: false }
  assert.equal(expose({ policy, grants: [grant] }), false)
  assert.equal(expose({ policy, scopeType: 'user', scopeId: PERSON, grants: [grant] }), false)
})

for (const agentKind of ['shared', 'personal_assistant'] as const) {
  test(`personal connection matching is exact for the ${agentKind} policy facts`, () => {
    const context = { ...scope, agentKind }
    assert.equal(expose({ context, scopeType: 'user', scopeId: PERSON }), true)
    assert.equal(expose({ context, scopeType: 'user', scopeId: OTHER,
      policy: { [ROW]: true }, grants: [grant] }), false)
    assert.equal(expose({ context: { ...context, effectiveUserId: null },
      scopeType: 'user', scopeId: PERSON, grants: [grant] }), false)
  })
}

for (const [scopeType, scopeId] of [['team', TEAM], ['project', PROJECT], ['channel', CHANNEL]]) {
  test(`an allow and grant cannot lift the ${scopeType} install ceiling`, () => {
    assert.equal(expose({ scopeType, scopeId, grants: [grant] }), true)
    assert.equal(expose({ scopeType, scopeId: OTHER, policy: { [ROW]: true }, grants: [grant] }), false)
    assert.equal(expose({ scopeType, scopeId, context: { ...scope, authorizedOrganization: false },
      grants: [grant] }), false)
  })
}

test('unsupported install scope refuses even an explicit grant', () => {
  assert.equal(expose({ scopeType: 'unknown', grants: [grant] }), false)
})

test('unprotected operations still obey install scope and explicit denial', () => {
  assert.equal(expose({ metadata: {} }), true)
  assert.equal(expose({ metadata: {}, scopeType: 'channel', scopeId: OTHER }), false)
  assert.equal(expose({ metadata: {}, policy: { [ROW]: false } }), false)
})

test('reserved first-party classification never accepts a Team-authored or missing-provenance shape', () => {
  // This is structural classification only; DB fixed descriptor ingress, not
  // a caller object, must prove the corresponding persisted product source.
  const descriptorShape = { organizationId: null, dataKind: 'PLATFORM_DESCRIPTOR',
    controlProvenanceDigest: 'a'.repeat(64), visibility: 'public', name: 'deep-water' }
  assert.equal(isManagedDeepWaterCatalog(descriptorShape), true)
  for (const invalid of [
    { ...descriptorShape, organizationId: TEAM },
    { ...descriptorShape, dataKind: 'TEAM_CATALOG_ENTRY' },
    { ...descriptorShape, visibility: 'private' },
    { ...descriptorShape, controlProvenanceDigest: null },
    { ...descriptorShape, controlProvenanceDigest: 'not-a-fixed-digest' },
    { ...descriptorShape, name: 'other-product' },
  ]) assert.equal(isManagedDeepWaterCatalog(invalid), false)
})
