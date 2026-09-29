import assert from 'node:assert/strict'
import test from 'node:test'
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

test('another public room\'s connector records its organisation, never the room', async () => {
  // Stamping the channel would withhold the reply from everyone who reads the
  // room without having joined it; the organisation restricts nobody inside it
  // and is what tells an external send gate the material is not the recipient's.
  const sink = createConsumedSourceSink()
  await recordMcpGuidePageSources(publicStandardChannel, sink, [{ exposedName: 'read', instanceId: 'public',
    scopeType: 'channel', scopeId: 'channel-1' } as McpToolEntry], JSON.stringify({
    operations: [{ id: 'group:public' }],
  }), room)
  assert.deepEqual(sink.list(), [{ scopeType: 'organization', scopeId: 'org-1' }])
})

test('a connector on the run\'s own public room records nothing, like the room\'s history', async () => {
  const sink = createConsumedSourceSink()
  await recordMcpSourceScope(publicStandardChannel, sink, { scopeType: 'channel', scopeId: 'channel-room' }, room)
  assert.deepEqual(sink.list(), [])
})

for (const scopeType of ['organization', 'system']) {
  test(`a connector installed at the ${scopeType} scope records the organisation`, async () => {
    // Everyone in the organisation reaches it, so no reply inside it is
    // restricted; an email recipient is outside it.
    const sink = createConsumedSourceSink()
    await recordMcpSourceScope({} as never, sink, { scopeType, scopeId: 'org-1' }, room)
    assert.deepEqual(sink.list(), [{ scopeType: 'organization', scopeId: 'org-1' }])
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
