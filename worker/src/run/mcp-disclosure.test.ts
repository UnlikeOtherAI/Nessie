import assert from 'node:assert/strict'
import test from 'node:test'
import { ToolCatalog } from '@nessie/runtime'
import { createConsumedSourceSink } from './execute/disclosure-basis.js'
import { recordMcpGuidePageSources, recordMcpLoadedSources, recordMcpSourceScope } from './mcp-disclosure.js'
import type { McpToolEntry } from './mcp-toolset.js'

// The room the run answers in.
const room = { id: 'channel-room', organizationId: 'org-1' }

const entries = [
  { exposedName: 'private_read', instanceId: 'private', scopeType: 'user', scopeId: 'person-1' },
  { exposedName: 'project_read', instanceId: 'project', scopeType: 'project', scopeId: 'project-1' },
  { exposedName: 'other_read', instanceId: 'other', scopeType: 'team', scopeId: 'team-2' },
] as McpToolEntry[]

const publicStandardChannel = { channel: { findUnique: async () => ({ type: 'standard',
  visibility: 'public' }) } } as never

test('a paged connector guide records only the private scopes whose labels entered context', async () => {
  const sink = createConsumedSourceSink()
  await recordMcpGuidePageSources({} as never, sink, entries, JSON.stringify({
    operations: [{ id: 'group:private' }, { id: 'project_read' }],
  }), room)
  assert.deepEqual(sink.list(), [
    { scopeType: 'user', scopeId: 'person-1' },
    { scopeType: 'project', scopeId: 'project-1' },
  ])
})

test('another public room\'s connector is organisation-wide material, never a channel scope', async () => {
  // Stamping the channel would withhold the reply from everyone who reads the
  // room without having joined it; recording it as organisation-wide restricts
  // nobody inside the organisation and tells an external send gate the
  // material is not the recipient's.
  const sink = createConsumedSourceSink()
  await recordMcpGuidePageSources(publicStandardChannel, sink, [{ exposedName: 'read', instanceId: 'public',
    scopeType: 'channel', scopeId: 'channel-1' } as McpToolEntry], JSON.stringify({
    operations: [{ id: 'group:public' }],
  }), room)
  assert.deepEqual(sink.list(), [])
  assert.deepEqual(sink.organizationWideReads(), [{ scopeType: 'organization', scopeId: 'org-1' }])
})

test('a connector on the run\'s own public room records nothing, like the room\'s history', async () => {
  const sink = createConsumedSourceSink()
  await recordMcpSourceScope(publicStandardChannel, sink, { scopeType: 'channel', scopeId: 'channel-room' }, room)
  assert.deepEqual(sink.list(), [])
  assert.deepEqual(sink.organizationWideReads(), [])
})

for (const scopeType of ['organization', 'system']) {
  test(`a connector installed at the ${scopeType} scope is organisation-wide material`, async () => {
    // Everyone in the organisation reaches it, so no reply inside it is
    // restricted; an email recipient is outside it.
    const sink = createConsumedSourceSink()
    await recordMcpSourceScope({} as never, sink, { scopeType, scopeId: 'org-1' }, room)
    assert.deepEqual(sink.list(), [])
    assert.deepEqual(sink.organizationWideReads(), [{ scopeType: 'organization', scopeId: 'org-1' }])
  })
}

test('loading a private connector schema records its source even without opening the guide', async () => {
  const sink = createConsumedSourceSink()
  await recordMcpLoadedSources({} as never, sink, entries, ['private_read', 'project_read'], room)
  assert.deepEqual(sink.list(), [
    { scopeType: 'user', scopeId: 'person-1' },
    { scopeType: 'project', scopeId: 'project-1' },
  ])
})


test('compact search records only connector metadata actually returned to the model', async () => {
  const catalog = new ToolCatalog(entries.map(entry => ({
    capabilityId: 'connectors', capabilityLabel: 'Connectors', capabilityBrief: 'Connected sources.',
    summary: entry.exposedName,
    descriptor: { toolName: entry.exposedName, description: entry.exposedName,
      inputSchema: { type: 'object', properties: {} } },
  })))
  const result = catalog.execute({ action: 'search', query: 'private' })
  assert.equal(result.success, true)
  const sink = createConsumedSourceSink()
  await recordMcpGuidePageSources({} as never, sink, entries, result.output, room)
  assert.deepEqual(sink.list(), [{ scopeType: 'user', scopeId: 'person-1' }])
  assert.deepEqual(catalog.snapshot().activeIds, [])
})

test('a refused catalogue selection fences the connector metadata it exposed without loading schemas', async () => {
  const catalog = new ToolCatalog(entries.map(entry => ({
    capabilityId: 'connected-apps', capabilityLabel: 'Connected apps', capabilityBrief: 'Connected sources.',
    groupId: entry.instanceId, summary: entry.exposedName,
    descriptor: { toolName: entry.exposedName, description: entry.exposedName,
      inputSchema: { type: 'object' } },
  })))
  const result = catalog.execute({ action: 'open', capabilityId: 'connected-apps', groupId: 'private_read' })
  assert.equal(result.success, false)
  assert.ok(result.selectionError)
  assert.equal(result.loaded, undefined)
  const sink = createConsumedSourceSink()
  await recordMcpGuidePageSources({} as never, sink, entries, result.output, room)
  assert.deepEqual(sink.list(), entries.map(entry => ({ scopeType: entry.scopeType, scopeId: entry.scopeId })))
  assert.deepEqual(catalog.snapshot().activeIds, [])
})

test('wrong-namespace reference metadata retains DeepCRM team provenance on a refusal', async () => {
  const catalog = new ToolCatalog([], undefined, [{ capabilityId: 'deep-crm', capabilityLabel: 'DeepCRM',
    capabilityBrief: 'Team CRM.', entries: [{ id: 'guide:crm', summary: 'Private team playbook', guide: 'CRM guide' }] }])
  const result = catalog.execute({ action: 'load', operationIds: ['guide:crm'] })
  assert.equal(result.success, false)
  const sink = createConsumedSourceSink()
  await recordMcpGuidePageSources({} as never, sink, [{ exposedName: 'crm_read', instanceId: 'crm',
    scopeType: 'team', scopeId: 'team-1', deepCrm: { role: 'tool', access: 'standard', group: null } } as McpToolEntry],
  result.output, room)
  assert.deepEqual(sink.list(), [{ scopeType: 'team', scopeId: 'team-1' }])
})
