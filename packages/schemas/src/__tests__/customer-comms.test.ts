import assert from 'node:assert/strict'
import test from 'node:test'

import {
  CommsAttachmentKindSchema,
  CommsConversationDetailSchema,
  CommsConversationListResponseSchema,
  CommsEndpointListResponseSchema,
  CommsEndpointProviderSchema,
  CommsEndpointSchema,
  CommsMessageListResponseSchema,
  CommsMessageSchema,
  CommsReplyLimitSchema,
  CommsReplyWindowSchema,
} from '../customer-comms.js'

const ids = {
  endpoint: '00000000-0000-4000-8000-000000000001',
  team: '00000000-0000-4000-8000-000000000002',
  conversation: '00000000-0000-4000-8000-000000000003',
  stream: '00000000-0000-4000-8000-000000000004',
  message: '00000000-0000-4000-8000-000000000005',
  room: '00000000-0000-4000-8000-000000000006',
  agent: '00000000-0000-4000-8000-000000000007',
  thread: '00000000-0000-4000-8000-000000000008',
}

/** The endpoint exactly as a replica one deploy behind sends it. */
const oldEndpoint = {
  id: ids.endpoint,
  label: 'Support',
  address: 'support@example.test',
  provider: 'email',
  teamId: ids.team,
  mailboxConnectionId: null,
  status: 'active',
  canRead: true,
  canReply: true,
  canSync: false,
  canManage: false,
  historyComplete: true,
  historyTruncated: false,
  activatedAt: null,
  health: 'healthy',
  syncHealthCode: 'healthy',
  lastSyncAttemptAt: null,
  lastSyncedAt: null,
}

/** The summary, message and stream as a replica one deploy behind sends them. */
const oldSummary = {
  id: ids.conversation,
  topic: 'Objednávka č. 1182 — kde je?',
  state: 'needs_reply',
  endpointId: ids.endpoint,
  provider: 'email',
  customerLabel: 'dana@example.test',
  contactId: null,
  customerSeed: 'dana@example.test',
  latestMessage: null,
  assignedUserId: null,
  assignedUserLabel: null,
  latestMessageAt: '2026-09-28T10:00:00.000Z',
  oldestNeedsReplyAt: '2026-09-28T10:00:00.000Z',
  resolutionOutcome: null,
  revision: 3,
}

const oldMessage = {
  id: ids.message,
  streamId: ids.stream,
  kind: 'inbound',
  body: 'Dobrý den, kdy mi příjde balík? 📦',
  occurredAt: '2026-09-28T10:00:00.000Z',
  authorLabel: null,
  authorUserId: null,
  deliveryState: null,
  replyDisposition: 'needs_reply',
}

const oldStream = {
  id: ids.stream,
  endpointId: ids.endpoint,
  subject: 'Order 1182',
  customerAddress: 'dana@example.test',
  identityId: null,
}

test('an old-shaped endpoint still parses and reads the new fields as off', () => {
  const parsed = CommsEndpointListResponseSchema.parse({
    endpoints: [oldEndpoint], availableMailboxes: [],
  }).endpoints[0]!
  assert.equal(parsed.repliesEnabled, false)
  assert.equal(parsed.canDisconnect, false)
  assert.equal(parsed.canManageAgents, false)
  assert.equal(parsed.connection, null)
  assert.equal(parsed.roomChannelId, null)
})

test('a Meta endpoint carries its connection and activity room', () => {
  const parsed = CommsEndpointSchema.parse({
    ...oldEndpoint,
    provider: 'facebook',
    address: 'facebook.com/harbourbooks',
    repliesEnabled: true,
    canDisconnect: true,
    canManageAgents: true,
    connection: { status: 'needs_reauthorization', lastVerifiedAt: '2026-09-28T09:00:00.000Z' },
    roomChannelId: ids.room,
  })
  assert.equal(parsed.provider, 'facebook')
  assert.deepEqual(parsed.connection, {
    status: 'needs_reauthorization', lastVerifiedAt: '2026-09-28T09:00:00.000Z',
  })
  assert.equal(parsed.roomChannelId, ids.room)
})

test('an endpoint refuses a provider or connection status outside the vocabulary', () => {
  assert.equal(CommsEndpointSchema.safeParse({ ...oldEndpoint, provider: 'messenger' }).success, false)
  assert.equal(CommsEndpointSchema.safeParse({
    ...oldEndpoint, connection: { status: 'expired', lastVerifiedAt: null },
  }).success, false)
  assert.equal(CommsEndpointSchema.safeParse({ ...oldEndpoint, roomChannelId: 'room-1' }).success, false)
})

test('the provider vocabulary is one enum that names Facebook', () => {
  assert.deepEqual(CommsEndpointProviderSchema.options, ['email', 'whatsapp', 'instagram', 'facebook'])
})

test('an old-shaped conversation summary reads as one no agent answers', () => {
  const parsed = CommsConversationListResponseSchema.parse({ conversations: [oldSummary] })
    .conversations[0]!
  assert.deepEqual(parsed.automation, {
    state: 'off', agent: null, mode: null, detail: null, activity: null, canResume: false,
    triggerNotice: null, triggerHealthReason: null,
  })
})

test('the automation default is a fresh object on every parse', () => {
  const first = CommsConversationListResponseSchema.parse({ conversations: [oldSummary] })
  const second = CommsConversationListResponseSchema.parse({ conversations: [oldSummary] })
  assert.notEqual(first.conversations[0]!.automation, second.conversations[0]!.automation)
})

test('a summary carries an agent that asked for help', () => {
  const parsed = CommsConversationListResponseSchema.parse({ conversations: [{
    ...oldSummary,
    provider: 'instagram',
    customerLabel: 'Dana Whitfield',
    automation: {
      state: 'paused_by_agent',
      agent: { id: ids.agent, name: 'Juno' },
      mode: 'automatic',
      detail: 'Customer wants a refund for order 1182',
      activity: { channelId: ids.room, threadId: ids.thread },
      canResume: true,
    },
  }] }).conversations[0]!
  assert.equal(parsed.automation.state, 'paused_by_agent')
  assert.equal(parsed.automation.activity?.threadId, ids.thread)
  // A replica one deploy behind sends no trigger notice; it reads as none.
  assert.equal(parsed.automation.triggerNotice, null)
})

test('a summary carries a trigger its health stopped, and W3A\'s role and pause names are gone', () => {
  const stopped = {
    state: 'trigger_paused', agent: { id: ids.agent, name: 'Juno' }, mode: 'automatic', detail: null,
    activity: null, canResume: false,
    triggerNotice: 'The person who chose this agent no longer manages this channel.',
    triggerHealthReason: 'internal_event_authority_lost',
  }
  const parse = (automation: Record<string, unknown>) =>
    CommsConversationListResponseSchema.safeParse({ conversations: [{ ...oldSummary, automation }] })
  const parsed = parse(stopped)
  assert.equal(parsed.success && parsed.data.conversations[0]!.automation.triggerHealthReason,
    'internal_event_authority_lost')
  assert.equal(parse({ ...stopped, mode: 'auto' }).success, false)
  assert.equal(parse({ ...stopped, state: 'paused_authority' }).success, false)
})

test('a summary refuses an automation state outside the vocabulary', () => {
  assert.equal(CommsConversationListResponseSchema.safeParse({ conversations: [{
    ...oldSummary,
    automation: {
      state: 'sleeping', agent: null, mode: null, detail: null, activity: null, canResume: false,
    },
  }] }).success, false)
})

test('an old-shaped message still parses with no author kind, attachments or error', () => {
  const parsed = CommsMessageListResponseSchema.parse({ messages: [oldMessage] }).messages[0]!
  assert.equal(parsed.authorKind, null)
  assert.deepEqual(parsed.attachments, [])
  assert.equal(parsed.deletedByCustomer, false)
  assert.equal(parsed.deliveryErrorCode, null)
})

test('a message carries what arrived beside its text, and why it failed', () => {
  const parsed = CommsMessageSchema.parse({
    ...oldMessage,
    kind: 'outbound',
    body: '',
    authorKind: 'agent',
    attachments: [{ kind: 'image' }, { kind: 'story_reply' }],
    deletedByCustomer: true,
    deliveryErrorCode: 'WINDOW_CLOSED',
  })
  assert.deepEqual(parsed.attachments.map((item) => item.kind), ['image', 'story_reply'])
  assert.equal(parsed.authorKind, 'agent')
})

test('a message refuses an author kind or attachment kind outside the vocabulary', () => {
  assert.equal(CommsMessageSchema.safeParse({ ...oldMessage, authorKind: 'bot' }).success, false)
  assert.equal(CommsMessageSchema.safeParse({
    ...oldMessage, attachments: [{ kind: 'gif' }],
  }).success, false)
  assert.equal(CommsAttachmentKindSchema.safeParse('unsupported').success, true)
})

test('an old-shaped conversation detail reads its streams as email with no window', () => {
  const parsed = CommsConversationDetailSchema.parse({
    conversation: {
      ...oldSummary,
      sendFenceRevision: 2,
      permissions: {
        canRead: true, canNote: true, canClaim: true,
        canAssign: false, canUpdateState: true, canReply: false,
      },
      streams: [oldStream],
      contact: null,
    },
    messages: [oldMessage],
  })
  const stream = parsed.conversation.streams[0]!
  assert.equal(stream.provider, 'email')
  assert.equal(stream.customerDisplayName, null)
  assert.deepEqual(stream.replyWindow, { state: 'none', closesAt: null, extended: false })
  assert.equal(stream.replyLimit, null)
  assert.equal(parsed.conversation.automation.state, 'off')
  assert.deepEqual(parsed.messages[0]!.attachments, [])
})

test('a Meta stream carries its reply window and limit', () => {
  const parsed = CommsConversationDetailSchema.parse({
    conversation: {
      ...oldSummary,
      provider: 'facebook',
      sendFenceRevision: 2,
      permissions: {
        canRead: true, canNote: true, canClaim: true,
        canAssign: false, canUpdateState: true, canReply: true,
      },
      streams: [{
        ...oldStream,
        subject: null,
        customerAddress: '6152483720011',
        provider: 'facebook',
        customerDisplayName: 'Dana Whitfield',
        replyWindow: { state: 'open', closesAt: '2026-09-29T10:00:00.000Z', extended: false },
        replyLimit: { unit: 'characters', max: 2000 },
      }],
      contact: null,
    },
    messages: [],
  })
  assert.deepEqual(parsed.conversation.streams[0]!.replyLimit, { unit: 'characters', max: 2000 })
})

test('a reply window and limit refuse malformed values', () => {
  assert.equal(CommsReplyWindowSchema.safeParse({
    state: 'ajar', closesAt: null, extended: false,
  }).success, false)
  assert.equal(CommsReplyWindowSchema.safeParse({
    state: 'open', closesAt: 'tomorrow', extended: false,
  }).success, false)
  assert.equal(CommsReplyLimitSchema.safeParse({ unit: 'utf8_bytes', max: 0 }).success, false)
  assert.equal(CommsReplyLimitSchema.safeParse({ unit: 'words', max: 100 }).success, false)
  assert.equal(CommsReplyLimitSchema.safeParse({ unit: 'utf8_bytes', max: 1000 }).success, true)
})
