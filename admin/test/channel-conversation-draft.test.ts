import assert from 'node:assert/strict'
import test from 'node:test'
import {
  channelConversationDraftIsEmpty,
  reviveChannelConversationDraft,
} from '../src/components/features/channels/channel-conversation-draft'

test('a new-conversation retry restores its exact message key, recipients and finished uploads', () => {
  const stored = {
    attachments: [
      {
        attachmentId: 'uploaded-file',
        clientId: 'upload-client-id',
        filename: 'brief.txt',
        pct: 100,
        sizeBytes: 24,
        status: 'done',
      },
      { clientId: 'in-flight', filename: 'not-finished.txt', sizeBytes: 8, status: 'uploading' },
    ],
    recipients: [{ id: 'agent-1', kind: 'agent' }],
    sendAttempt: {
      agentMentions: [],
      attachmentIds: ['uploaded-file'],
      channelId: 'channel-1',
      clientMessageId: 'message-key-1',
      content: 'masked first message',
      creditBudgetIntent: { limitCredits: '12.75' },
      recipients: [{ id: 'agent-1', kind: 'agent' }],
      threadId: 'thread-1',
    },
    text: 'masked first message',
  }

  const restored = reviveChannelConversationDraft(stored)
  assert.deepEqual(restored, {
    attachments: [stored.attachments[0]],
    recipients: [{ id: 'agent-1', kind: 'agent' }],
    sendAttempt: stored.sendAttempt,
    text: 'masked first message',
  })
  assert.equal(channelConversationDraftIsEmpty(restored!), false)
  const agentOnly = reviveChannelConversationDraft({
    ...stored, sendAttempt: { ...stored.sendAttempt, channelMentionUserIds: [] },
  })
  assert.deepEqual(agentOnly?.sendAttempt?.channelMentionUserIds, [], 'an explicit empty human audience survives retry')
  const picked = reviveChannelConversationDraft({
    ...stored, sendAttempt: {
      ...stored.sendAttempt, recipients: [{ id: 'sam', kind: 'user' }], channelMentionUserIds: ['sam', 'removed'],
    },
  })
  assert.deepEqual(picked?.sendAttempt?.channelMentionUserIds, ['sam'])
  assert.deepEqual(restored?.sendAttempt?.creditBudgetIntent, { limitCredits: '12.75' })
  assert.equal(reviveChannelConversationDraft({ ...stored, sendAttempt: { clientMessageId: '' } })?.sendAttempt, undefined)

  const invalidCap = reviveChannelConversationDraft({
    ...stored,
    sendAttempt: { ...stored.sendAttempt, creditBudgetIntent: { limitCredits: '12.7500001' } },
  })
  assert.equal(invalidCap?.sendAttempt?.clientMessageId, 'message-key-1')
  assert.equal(invalidCap?.sendAttempt?.creditBudgetIntentInvalid, true)
  const invalidCapAfterReload = reviveChannelConversationDraft(invalidCap)
  assert.equal(invalidCapAfterReload?.sendAttempt?.clientMessageId, 'message-key-1')
  assert.equal(invalidCapAfterReload?.sendAttempt?.creditBudgetIntentInvalid, true)
})
