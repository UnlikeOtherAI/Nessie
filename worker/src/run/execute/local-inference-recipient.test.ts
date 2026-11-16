import assert from 'node:assert/strict'
import test from 'node:test'

import { createConsumedSourceSink } from './disclosure-basis.js'
import { localInferenceRecipientError } from './local-inference-dispatch-error.js'
import { localInferenceRecipientRefusal } from './local-inference-recipient.js'
import { conversationTurnLineage } from './private-conversation-lineage.js'

const reader = (userId: string, ...channelIds: string[]) => ({
  kind: 'user' as const,
  scopes: channelIds.map((scopeId) => ({ scopeId, scopeType: 'channel' })),
  userId,
})

const privateSources = (...sources: Array<[channelId: string, authorUserId: string | null]>) => {
  const consumedSources = createConsumedSourceSink()
  for (const [sourceChannelId, sourceAuthorUserId] of sources) {
    consumedSources.addPrivateConversationSource({ sourceAuthorUserId, sourceChannelId })
  }
  return consumedSources
}

test('a computer is sent what the person it is sent as can read, and nothing else', () => {
  const consumedSources = privateSources(['channel-1', 'owner-1'])
  assert.equal(localInferenceRecipientRefusal({
    context: { consumedSources }, ownerUserId: 'owner-1', viewer: reader('owner-1', 'channel-1'),
  }), null)
  // The whole consumed basis: a private conversation counts as its channel.
  assert.equal(localInferenceRecipientRefusal({
    context: { consumedSources }, ownerUserId: 'owner-1', viewer: reader('owner-1'),
  }), 'source_unreadable')
  // A second room the person is not in refuses, whoever wrote there, themselves included.
  for (const author of ['owner-1', 'someone-else', null]) {
    assert.equal(localInferenceRecipientRefusal({
      context: { consumedSources: privateSources(['channel-1', 'owner-1'], ['channel-2', author]) },
      ownerUserId: 'owner-1', viewer: reader('owner-1', 'channel-1'),
    }), 'source_unreadable')
  }
  // Any other source the run holds is read the same way.
  const withDocument = privateSources(['channel-1', 'owner-1'])
  withDocument.add({ scopeId: 'project-1', scopeType: 'project' })
  assert.equal(localInferenceRecipientRefusal({
    context: { consumedSources: withDocument }, ownerUserId: 'owner-1', viewer: reader('owner-1', 'channel-1'),
  }), 'source_unreadable')

  assert.equal(localInferenceRecipientRefusal({
    context: { consumedSources }, ownerUserId: null, viewer: reader('owner-1', 'channel-1'),
  }), 'no_owner')
})

test('who wrote a private message does not decide whether a computer may be sent it', () => {
  // A colleague's words, and words nobody recorded an author for, in rooms the person reads.
  const consumedSources = privateSources(
    ['channel-1', 'owner-1'], ['channel-1', 'someone-else'], ['channel-1', null], ['channel-2', 'someone-else'],
  )
  assert.equal(localInferenceRecipientRefusal({
    context: { consumedSources }, ownerUserId: 'owner-1', viewer: reader('owner-1', 'channel-1', 'channel-2'),
  }), null)
})

test('a conversation whose history recorded no author still reaches its person\'s computer', () => {
  // Production, 2026-11-16: "hey" in a Personal Assistant home was refused.
  // The window held agent posts with no recorded author, and every reply since
  // had inherited and stored the unknown marker they are read back with.
  const room = { id: 'channel-1', visibility: 'private' }
  const row = (overrides: Record<string, unknown>) => ({
    agentId: null, basisScopes: [], disclosureSources: [], metadata: null, onBehalfOfUserId: null,
    role: 'assistant', userId: null, ...overrides,
  })
  const window = [
    // An agent post that recorded no author: older than source lineage, or a watch's.
    row({ agentId: 'agent-1', content: 'An earlier answer.' }),
    row({ role: 'user', userId: 'owner-1', content: 'thanks' }),
    // A later reply, stamped with what its run had read: the owner and the marker.
    row({ agentId: 'agent-1', content: 'You are welcome.', disclosureSources: [
      { sourceAuthorUserId: 'owner-1', sourceChannelId: 'channel-1' },
      { sourceAuthorUserId: null, sourceChannelId: 'channel-1' },
    ] }),
    row({ role: 'user', userId: 'owner-1', content: 'hey' }),
  ]
  const consumedSources = createConsumedSourceSink()
  for (const message of window) {
    const lineage = conversationTurnLineage(message, room)
    consumedSources.addAll(lineage.basisScopes)
    for (const source of lineage.disclosureSources) consumedSources.addPrivateConversationSource(source)
  }
  // The lineage itself is unchanged: sharing and export still see an unknown author.
  assert.deepEqual(consumedSources.privateConversationSources(), [
    { sourceAuthorUserId: null, sourceChannelId: 'channel-1' },
    { sourceAuthorUserId: 'owner-1', sourceChannelId: 'channel-1' },
  ])
  assert.equal(localInferenceRecipientRefusal({
    context: { consumedSources }, ownerUserId: 'owner-1', viewer: reader('owner-1', 'channel-1'),
  }), null)
})

test('on a shared computer the prompt is sent as the asking teammate', () => {
  // A private room the teammate reads, with the owner's and a third person's messages in it.
  const consumedSources = privateSources(['dm-1', 'teammate-1'], ['dm-1', 'owner-1'], ['dm-1', 'someone-else'])
  assert.equal(localInferenceRecipientRefusal({
    context: { consumedSources }, ownerUserId: 'owner-1', viewer: reader('teammate-1', 'dm-1'),
  }), null)
  // The teammate sends only what they may read.
  assert.equal(localInferenceRecipientRefusal({
    context: { consumedSources }, ownerUserId: 'owner-1', viewer: reader('teammate-1'),
  }), 'source_unreadable')
})

test('a refusal is told as its cause: only an unreadable source is a source-permission notice', () => {
  const source = localInferenceRecipientError('source_unreadable')
  assert.equal(source.message, 'source_not_allowed')
  assert.equal(source.notice, 'local_source_permission')
  assert.equal(localInferenceRecipientError('authority_unavailable').notice, 'identity_authority_unavailable')
  assert.equal(localInferenceRecipientError('sender_refused').notice, 'requester_identity')
  assert.equal(localInferenceRecipientError('no_owner').notice, 'local_configuration')
  for (const reason of ['source_unreadable', 'authority_unavailable', 'sender_refused', 'no_owner'] as const) {
    assert.equal(localInferenceRecipientError(reason).retryable, false)
  }
})
