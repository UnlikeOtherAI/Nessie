import assert from 'node:assert/strict'
import test from 'node:test'
import { loadThoughtDisclosureLineage } from '@nessie/memory'
import { createConsumedSourceSink } from './disclosure-basis.js'
import { admitRememberedThoughtLineage } from './memory-lineage.js'
import { roomShareOf } from './agent-message.js'
import { runMemorySearchTool } from '../pa-tools/memory-tools.js'

const userId = 'owner'
const sourceChannelId = 'deleted-source'
const lineage = (author: string | null = userId) => ({
  thoughtId: 'memory', audienceType: 'user', audienceId: userId,
  sources: [{ sourceChannelId, sourceAuthorUserId: author }],
})
const loadedLineage = async (author: string | null = userId, originalChannelId = sourceChannelId) => {
  const [loaded] = await loadThoughtDisclosureLineage({ query: async () => ({ rows: [{
    thoughtId: 'memory', audienceType: 'channel', audienceId: originalChannelId, sourcePresent: false,
    ownerType: 'agent', ownerId: 'agent', userId,
    sourceChannelId, sourceAuthorUserId: author,
  }] }) }, ['memory'])
  return loaded!
}
const fixture = () => {
  const sink = createConsumedSourceSink()
  sink.openRequestedReads({ messageId: 'live-turn', userId, scopeKeys: new Set([`user:${userId}`]) })
  const run = { channel: { id: 'destination', organizationId: 'org', projectId: 'project', teamId: 'team' },
    consumedSources: sink, boundAgentIds: [] }
  return { sink, run }
}

test('a trusted sole-author orphan memory may be shared only through its owner live read', async () => {
  const { sink, run } = fixture()
  await admitRememberedThoughtLineage({} as never, sink, [await loadedLineage()])
  assert.deepEqual(roomShareOf(run as never), { requestedBy: userId, sharedBy: null, restriction: [] })
  assert.deepEqual(sink.list(), [{ scopeId: userId, scopeType: 'user' },
    { scopeId: sourceChannelId, scopeType: 'channel' }], 'the retained source is never removed')
  assert.deepEqual(sink.privateConversationSources(), lineage().sources)
  assert(!sink.requester()?.scopeKeys.has(`channel:${sourceChannelId}`), 'no deleted-room entitlement is granted')
})

for (const author of [null, 'another-person']) {
  test(`an orphan memory with ${author ?? 'unknown'} private authorship cannot be shared`, async () => {
    const { sink, run } = fixture()
    await admitRememberedThoughtLineage({} as never, sink, [await loadedLineage(author)])
    assert.equal(roomShareOf(run as never).requestedBy, null)
    assert.equal(roomShareOf(run as never).restriction.length, 2)
  })
}

for (const kind of ['ordinary', 'assembled', 'checkpoint'] as const) {
  test(`an owned memory cannot authorize ${kind} bytes from that source`, async () => {
    const { sink, run } = fixture()
    await admitRememberedThoughtLineage({} as never, sink, [await loadedLineage()])
    if (kind === 'ordinary') sink.addPrivateConversationSource(lineage().sources[0]!)
    else if (kind === 'assembled') sink.assembled().add({ scopeId: sourceChannelId, scopeType: 'channel' })
    else sink.addAll([{ scopeId: sourceChannelId, scopeType: 'channel' }])
    assert.equal(roomShareOf(run as never).requestedBy, null)
    assert.deepEqual(sink.ownedRequestedMemoryScopes(), [])
  })
}

test('a different original audience and an unattended recall never mint an owner-memory share proof', async () => {
  const { sink, run } = fixture()
  await admitRememberedThoughtLineage({} as never, sink,
    [await loadedLineage(userId, 'different-source')])
  assert.equal(roomShareOf(run as never).requestedBy, null)
  const unattended = createConsumedSourceSink()
  await admitRememberedThoughtLineage({} as never, unattended, [await loadedLineage()])
  assert.deepEqual(unattended.ownedRequestedMemoryScopes(), [])
})

for (const kind of ['fabricated', 'serialized', 'mutated'] as const) {
  test(`a ${kind} lineage cannot borrow the trusted loader's owner-memory proof`, async () => {
    const { sink, run } = fixture()
    const loaded = await loadedLineage()
    const candidate = kind === 'fabricated' ? lineage()
      : kind === 'serialized' ? structuredClone(loaded) : loaded
    if (kind === 'mutated') candidate.thoughtId = 'another-memory'
    await admitRememberedThoughtLineage({} as never, sink, [candidate])
    assert.equal(roomShareOf(run as never).requestedBy, null)
    assert.deepEqual(sink.ownedRequestedMemoryScopes(), [])
  })
}

test('the confined automatic email handler cannot borrow any memory read or owner-memory proof', async () => {
  await assert.rejects(runMemorySearchTool({
    runContext: { run: { personalInferenceSnapshot: null }, emailTriggerReply: {} }, memoryCaptureConfig: {},
  } as never, { query: 'porad mi soukromý plán pls' }), /not available here/)
})
