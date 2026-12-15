import test from 'node:test'
import assert from 'node:assert/strict'
import { createConsumedSourceSink } from '../execute/disclosure-basis.js'
import { sharedWireframeOutputBasis } from './wireframe-authoring.js'

const packageBasis = [{ scopeType: 'project', scopeId: 'project' }]
const owner = { channelId: 'editor', userId: 'owner', allowed: packageBasis, preserve: packageBasis }
const source = () => {
  const sink = createConsumedSourceSink()
  sink.add({ scopeType: 'channel', scopeId: 'editor' })
  sink.add({ scopeType: 'project', scopeId: 'project' })
  sink.addPrivateConversationSource({ sourceChannelId: 'editor', sourceAuthorUserId: 'owner' })
  return sink
}
test('author-directed package output preserves package scope without changing the private run sink', () => {
  const sink = source()
  const before = { basis: sink.list(), authors: sink.privateConversationSources() }
  assert.deepEqual(sharedWireframeOutputBasis(sink, owner), owner.allowed)
  assert.deepEqual({ basis: sink.list(), authors: sink.privateConversationSources() }, before)
})
test('another person, unknown author or another private conversation refuses shared output', () => {
  for (const lineage of [
    { sourceChannelId: 'editor', sourceAuthorUserId: 'other' },
    { sourceChannelId: 'editor', sourceAuthorUserId: null },
    { sourceChannelId: 'other-channel', sourceAuthorUserId: 'owner' },
  ]) {
    const sink = source(); sink.addPrivateConversationSource(lineage)
    assert.throws(() => sharedWireframeOutputBasis(sink, owner), /private source/)
  }
})
test('unrelated recalled source cannot silently narrow the shared package or be stripped', () => {
  const sink = source(); sink.add({ scopeType: 'agent', scopeId: 'private-agent' })
  assert.throws(() => sharedWireframeOutputBasis(sink, owner), /outside this document/)
  assert.equal(sink.list().some(scope => scope.scopeId === 'private-agent'), true)
})

test('editing a shared package preserves its source basis without adding its private storage home', () => {
  const sink = source()
  sink.add({ scopeType: 'user', scopeId: 'package-owner' })
  assert.deepEqual(sharedWireframeOutputBasis(sink, { ...owner,
    allowed: [...owner.allowed, { scopeType: 'user', scopeId: 'package-owner' }],
  }), packageBasis)
  assert.equal(sink.list().some(scope => scope.scopeId === 'package-owner'), true)
})
