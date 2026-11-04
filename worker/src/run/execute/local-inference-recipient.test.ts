import assert from 'node:assert/strict'
import test from 'node:test'

import { createConsumedSourceSink } from './disclosure-basis.js'
import { localInferenceRecipientIsAuthorized } from './local-inference-recipient.js'

const sourceSink = () => {
  const consumedSources = createConsumedSourceSink()
  consumedSources.add({ scopeId: 'channel-1', scopeType: 'channel' })
  consumedSources.addPrivateConversationSource({
    sourceAuthorUserId: 'owner-1',
    sourceChannelId: 'channel-1',
  })
  return consumedSources
}

test('a local recipient needs the whole consumed basis and its own private lineage', () => {
  const authorized = () => localInferenceRecipientIsAuthorized({
    context: { consumedSources: sourceSink() },
    ownerUserId: 'owner-1',
    viewer: {
      kind: 'user',
      scopes: [{ scopeId: 'channel-1', scopeType: 'channel' }],
      userId: 'owner-1',
    },
  })
  assert.equal(authorized(), true)

  assert.equal(localInferenceRecipientIsAuthorized({
    context: { consumedSources: sourceSink() },
    ownerUserId: 'owner-1',
    viewer: { kind: 'user', scopes: [], userId: 'owner-1' },
  }), false)

  const unknownLineage = sourceSink()
  unknownLineage.addPrivateConversationSource({
    sourceAuthorUserId: null,
    sourceChannelId: 'channel-1',
  })
  assert.equal(localInferenceRecipientIsAuthorized({
    context: { consumedSources: unknownLineage },
    ownerUserId: 'owner-1',
    viewer: {
      kind: 'user',
      scopes: [{ scopeId: 'channel-1', scopeType: 'channel' }],
      userId: 'owner-1',
    },
  }), false)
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
  assert.equal(localInferenceRecipientIsAuthorized({ context: { consumedSources: teammateConversation() },
    ownerUserId: 'owner-1', senderUserId: 'teammate-1', viewer: teammateViewer }), true)
  // Without a share the owner is the only sender, and the teammate's words are not theirs to send.
  assert.equal(localInferenceRecipientIsAuthorized({ context: { consumedSources: teammateConversation() },
    ownerUserId: 'owner-1', viewer: teammateViewer }), false)

  // A third person's private message in the same room is still refused.
  const thirdParty = teammateConversation()
  thirdParty.addPrivateConversationSource({ sourceAuthorUserId: 'someone-else', sourceChannelId: 'dm-1' })
  assert.equal(localInferenceRecipientIsAuthorized({ context: { consumedSources: thirdParty },
    ownerUserId: 'owner-1', senderUserId: 'teammate-1', viewer: teammateViewer }), false)

  // The teammate sends only what they may read.
  assert.equal(localInferenceRecipientIsAuthorized({ context: { consumedSources: teammateConversation() },
    ownerUserId: 'owner-1', senderUserId: 'teammate-1', viewer: { ...teammateViewer, scopes: [] } }), false)
})
