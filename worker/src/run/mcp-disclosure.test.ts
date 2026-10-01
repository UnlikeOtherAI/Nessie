import assert from 'node:assert/strict'
import test from 'node:test'
import { createConsumedSourceSink } from './execute/disclosure-basis.js'
import { recordMcpGuidePageSources, recordMcpLoadedSources, recordMcpSourceScope } from './mcp-disclosure.js'
import type { McpToolEntry } from './mcp-toolset.js'

// Pure disclosure-accounting facts; these stubs never admit content.
// The actual read and destination both retain their original Team boundary.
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

test('a public room in the admitted Team adds only an external-forwarding marker', async () => {
  // The identifier-only marker records information flow; it never chooses
  // a source admission or permits publication into a sibling Team.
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
  test(`legacy ${scopeType} placement adds only an external-forwarding marker`, async () => {
    // Placement does not lift the admitted Team boundary. The marker is
    // retained only for downstream external-forwarding checks.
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
