import assert from 'node:assert/strict'
import test from 'node:test'

import { shouldPollConversationReminders } from '../src/facades/threads/reminder-scope'

test('reminders polling skips newly opened agent DM home screens until a conversation is open', () => {
  const agentDm = { systemChannelType: null, type: 'dm', viewerIsMember: true }
  assert.equal(
    shouldPollConversationReminders({
      activeChannel: agentDm,
      activeThreadId: 'thread-default',
      inSessionHome: true,
    }),
    false,
  )
  assert.equal(
    shouldPollConversationReminders({
      activeChannel: agentDm,
      activeThreadId: 'thread-conversation',
      inSessionHome: false,
    }),
    true,
  )
})

test('reminders polling skips system channels, missing threads, and unjoined standard rooms', () => {
  assert.equal(
    shouldPollConversationReminders({
      activeChannel: { systemChannelType: 'personal_assistant', type: 'dm', viewerIsMember: true },
      activeThreadId: 'thread-1',
    }),
    false,
  )
  assert.equal(
    shouldPollConversationReminders({
      activeChannel: { systemChannelType: null, type: 'standard', viewerIsMember: false },
      activeThreadId: 'thread-1',
    }),
    false,
  )
  assert.equal(
    shouldPollConversationReminders({
      activeChannel: { systemChannelType: null, type: 'standard', viewerIsMember: true },
      activeThreadId: 'thread-1',
    }),
    true,
  )
  assert.equal(
    shouldPollConversationReminders({
      activeChannel: { systemChannelType: null, type: 'dm', viewerIsMember: true },
      activeThreadId: null,
    }),
    false,
  )
})
