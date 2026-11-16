import assert from 'node:assert/strict'
import test from 'node:test'

import { createConsumedSourceSink } from './disclosure-basis.js'
import { localInferenceRecipientError } from './local-inference-dispatch-error.js'
import { localInferenceRecipientRefusal } from './local-inference-recipient.js'
import { conversationTurnLineage } from './private-conversation-lineage.js'

const sourceSink = () => {
  const consumedSources = createConsumedSourceSink()
  consumedSources.add({ scopeId: 'channel-1', scopeType: 'channel' })
  consumedSources.addPrivateConversationSource({
    sourceAuthorUserId: 'owner-1',
    sourceChannelId: 'channel-1',
  })
  return consumedSources
}

const ownerViewer = {
  kind: 'user' as const,
  scopes: [{ scopeId: 'channel-1', scopeType: 'channel' }],
  userId: 'owner-1',
}

/** A room several people read: nobody is its sole reader. */
const sharedRoom = { channel: { id: 'channel-1' }, soleReaderUserId: null }
/** The owner's own one-person conversation with the agent. */
const ownHome = { channel: { id: 'channel-1' }, soleReaderUserId: 'owner-1' }

test('a local recipient needs the whole consumed basis and its own private lineage', () => {
  const refusal = () => localInferenceRecipientRefusal({
    context: { ...sharedRoom, consumedSources: sourceSink() },
    ownerUserId: 'owner-1',
    viewer: ownerViewer,
  })
  assert.equal(refusal(), null)

  assert.equal(localInferenceRecipientRefusal({
    context: { ...sharedRoom, consumedSources: sourceSink() },
    ownerUserId: 'owner-1',
    viewer: { kind: 'user', scopes: [], userId: 'owner-1' },
  }), 'source_unreadable')

  assert.equal(localInferenceRecipientRefusal({
    context: { ...sharedRoom, consumedSources: sourceSink() }, ownerUserId: null, viewer: ownerViewer,
  }), 'no_owner')

  const unknownLineage = sourceSink()
  unknownLineage.addPrivateConversationSource({
    sourceAuthorUserId: null,
    sourceChannelId: 'channel-1',
  })
  assert.equal(localInferenceRecipientRefusal({
    context: { ...sharedRoom, consumedSources: unknownLineage },
    ownerUserId: 'owner-1',
    viewer: ownerViewer,
  }), 'source_unknown_author')
})

test('a person\'s own one-person conversation reaches their computer whatever its history recorded', () => {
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
  assert.deepEqual(consumedSources.privateConversationSources(), [
    { sourceAuthorUserId: null, sourceChannelId: 'channel-1' },
    { sourceAuthorUserId: 'owner-1', sourceChannelId: 'channel-1' },
  ])

  assert.equal(localInferenceRecipientRefusal({
    context: { ...ownHome, consumedSources }, ownerUserId: 'owner-1', viewer: ownerViewer,
  }), null)
  // The same history in a room somebody else can read is still refused.
  assert.equal(localInferenceRecipientRefusal({
    context: { ...sharedRoom, consumedSources }, ownerUserId: 'owner-1', viewer: ownerViewer,
  }), 'source_unknown_author')
})

test('an unknown author is accepted only for the sender\'s own one-person conversation', () => {
  const withUnknown = (sourceChannelId: string) => {
    const consumedSources = sourceSink()
    consumedSources.addPrivateConversationSource({ sourceAuthorUserId: null, sourceChannelId })
    return consumedSources
  }
  const reads = (...channelIds: string[]) => ({
    ...ownerViewer, scopes: channelIds.map((scopeId) => ({ scopeId, scopeType: 'channel' })),
  })

  // Another conversation's unknown material, read into the owner's own home.
  assert.equal(localInferenceRecipientRefusal({
    context: { ...ownHome, consumedSources: withUnknown('channel-2') },
    ownerUserId: 'owner-1', viewer: reads('channel-1', 'channel-2'),
  }), 'source_unknown_author')

  // Another person's words in the owner's own home: a known author is never re-read as the owner.
  const otherAuthor = sourceSink()
  otherAuthor.addPrivateConversationSource({ sourceAuthorUserId: 'someone-else', sourceChannelId: 'channel-2' })
  assert.equal(localInferenceRecipientRefusal({
    context: { ...ownHome, consumedSources: otherAuthor },
    ownerUserId: 'owner-1', viewer: reads('channel-1', 'channel-2'),
  }), 'source_other_author')

  // A room whose one reader is somebody other than the person the prompt is sent as.
  assert.equal(localInferenceRecipientRefusal({
    context: { channel: { id: 'channel-1' }, soleReaderUserId: 'teammate-1', consumedSources: withUnknown('channel-1') },
    ownerUserId: 'owner-1', viewer: ownerViewer,
  }), 'source_unknown_author')

  // A teammate's own one-person conversation with a team agent on a shared computer.
  const teammateHome = createConsumedSourceSink()
  teammateHome.addPrivateConversationSource({ sourceAuthorUserId: 'teammate-1', sourceChannelId: 'channel-1' })
  teammateHome.addPrivateConversationSource({ sourceAuthorUserId: null, sourceChannelId: 'channel-1' })
  assert.equal(localInferenceRecipientRefusal({
    context: { channel: { id: 'channel-1' }, soleReaderUserId: 'teammate-1', consumedSources: teammateHome },
    ownerUserId: 'owner-1', senderUserId: 'teammate-1', viewer: { ...ownerViewer, userId: 'teammate-1' },
  }), null)
})

test('on a shared computer the asking teammate is the sender of their own private conversation', () => {
  const teammateConversation = () => {
    const consumedSources = createConsumedSourceSink()
    consumedSources.addPrivateConversationSource({ sourceAuthorUserId: 'teammate-1', sourceChannelId: 'dm-1' })
    consumedSources.addPrivateConversationSource({ sourceAuthorUserId: 'owner-1', sourceChannelId: 'dm-1' })
    return consumedSources
  }
  const teammateViewer = {
    kind: 'user' as const, scopes: [{ scopeId: 'dm-1', scopeType: 'channel' }], userId: 'teammate-1',
  }
  const room = { channel: { id: 'dm-1' }, soleReaderUserId: null }
  assert.equal(localInferenceRecipientRefusal({ context: { ...room, consumedSources: teammateConversation() },
    ownerUserId: 'owner-1', senderUserId: 'teammate-1', viewer: teammateViewer }), null)
  // Without a share the owner is the only sender, and the teammate's words are not theirs to send.
  assert.equal(localInferenceRecipientRefusal({ context: { ...room, consumedSources: teammateConversation() },
    ownerUserId: 'owner-1', viewer: teammateViewer }), 'source_other_author')

  // A third person's private message in the same room is still refused.
  const thirdParty = teammateConversation()
  thirdParty.addPrivateConversationSource({ sourceAuthorUserId: 'someone-else', sourceChannelId: 'dm-1' })
  assert.equal(localInferenceRecipientRefusal({ context: { ...room, consumedSources: thirdParty },
    ownerUserId: 'owner-1', senderUserId: 'teammate-1', viewer: teammateViewer }), 'source_other_author')

  // The teammate sends only what they may read.
  assert.equal(localInferenceRecipientRefusal({ context: { ...room, consumedSources: teammateConversation() },
    ownerUserId: 'owner-1', senderUserId: 'teammate-1', viewer: { ...teammateViewer, scopes: [] } }),
  'source_unreadable')
})

test('a refusal is told as its cause: only a refused source is a source-permission notice', () => {
  for (const reason of ['source_unreadable', 'source_unknown_author', 'source_other_author'] as const) {
    const failure = localInferenceRecipientError(reason)
    assert.equal(failure.message, 'source_not_allowed')
    assert.equal(failure.notice, 'local_source_permission')
    assert.equal(failure.retryable, false)
  }
  assert.equal(localInferenceRecipientError('authority_unavailable').notice, 'identity_authority_unavailable')
  assert.equal(localInferenceRecipientError('sender_refused').notice, 'requester_identity')
  assert.equal(localInferenceRecipientError('no_owner').notice, 'local_configuration')
  for (const reason of ['authority_unavailable', 'sender_refused', 'no_owner'] as const) {
    assert.equal(localInferenceRecipientError(reason).retryable, false)
  }
})
