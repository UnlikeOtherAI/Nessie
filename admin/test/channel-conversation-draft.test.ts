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
  assert.equal(reviveChannelConversationDraft({ ...stored, sendAttempt: { clientMessageId: '' } })?.sendAttempt, undefined)
})
