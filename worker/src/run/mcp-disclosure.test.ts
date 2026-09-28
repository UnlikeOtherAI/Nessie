import assert from 'node:assert/strict'
import test from 'node:test'
import { createConsumedSourceSink } from './execute/disclosure-basis.js'
import { recordMcpGuidePageSources, recordMcpLoadedSources } from './mcp-disclosure.js'
import type { McpToolEntry } from './mcp-toolset.js'

const entries = [
  { exposedName: 'private_read', instanceId: 'private', scopeType: 'user', scopeId: 'person-1' },
  { exposedName: 'project_read', instanceId: 'project', scopeType: 'project', scopeId: 'project-1' },
  { exposedName: 'other_read', instanceId: 'other', scopeType: 'team', scopeId: 'team-2' },
] as McpToolEntry[]

test('a paged connector guide records only the private scopes whose labels entered context', async () => {
  const sink = createConsumedSourceSink()
  await recordMcpGuidePageSources({} as never, sink, entries, JSON.stringify({
    operations: [{ id: 'group:private' }, { id: 'project_read' }],
  }))
  assert.deepEqual(sink.list(), [
    { scopeType: 'user', scopeId: 'person-1' },
    { scopeType: 'project', scopeId: 'project-1' },
  ])
})

test('public channel metadata adds no needless restriction', async () => {
  const sink = createConsumedSourceSink()
  await recordMcpGuidePageSources({ channel: { findUnique: async () => ({ type: 'standard',
    visibility: 'public' }) } } as never, sink, [{ exposedName: 'read', instanceId: 'public',
    scopeType: 'channel', scopeId: 'channel-1' } as McpToolEntry], JSON.stringify({
    operations: [{ id: 'group:public' }],
  }))
  assert.deepEqual(sink.list(), [])
})

test('loading a private connector schema records its source even without opening the guide', async () => {
  const sink = createConsumedSourceSink()
  await recordMcpLoadedSources({} as never, sink, entries, ['private_read', 'project_read'])
  assert.deepEqual(sink.list(), [
    { scopeType: 'user', scopeId: 'person-1' },
    { scopeType: 'project', scopeId: 'project-1' },
  ])
})
