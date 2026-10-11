// Facebook Page and Instagram state for the Clients browser suites: the two
// Meta channels, their conversations, the connect attempt and each channel's
// agents, answered as the API lane's routes answer them
// (docs/plans/2026-09-28-comms/meta-channels.md §7-§9, meta-channel-agents.md §2).
// Every value here is what those routes send; a setter moves one piece of
// state so a runner can photograph each screen in each state.
import { fileIds, filesMessageAttachments } from './attachment-fixtures.mjs'

export const metaIds = {
  facebook: 'f0000000-0000-4000-8000-000000000001',
  instagram: 'f0000000-0000-4000-8000-000000000002',
  room: 'f0000000-0000-4000-8000-000000000003',
  session: 'f0000000-0000-4000-8000-000000000004',
  teamSupport: '88888888-8888-4888-8888-888888888888',
  teamSales: 'f0000000-0000-4000-8000-000000000005',
  juno: 'a0000000-0000-4000-8000-000000000001',
  mira: 'a0000000-0000-4000-8000-000000000002',
  otto: 'a0000000-0000-4000-8000-000000000003',
  dana: 'c0000000-0000-4000-8000-000000000001',
  zoe: 'c0000000-0000-4000-8000-000000000002',
  hanako: 'c0000000-0000-4000-8000-000000000003',
  lukasz: 'c0000000-0000-4000-8000-000000000004',
  nameless: 'c0000000-0000-4000-8000-000000000005',
  danaStream: 'd0000000-0000-4000-8000-000000000001',
  zoeStream: 'd0000000-0000-4000-8000-000000000002',
  hanakoStream: 'd0000000-0000-4000-8000-000000000003',
  lukaszStream: 'd0000000-0000-4000-8000-000000000004',
  namelessStream: 'd0000000-0000-4000-8000-000000000005',
  marta: 'c0000000-0000-4000-8000-000000000006',
  martaStream: 'd0000000-0000-4000-8000-000000000006',
  thread: 'e0000000-0000-4000-8000-000000000001',
  user: '77777777-7777-4777-8777-777777777777',
}

const MINUTE = 60_000
const HOUR = 60 * MINUTE
export const META_NOW = '2026-09-28T10:30:00.000Z'
const at = (offsetMs) => new Date(Date.parse(META_NOW) + offsetMs).toISOString()

export const automationOff = () => ({
  state: 'off', agent: null, mode: null, detail: null, activity: null, canResume: false,
})

const juno = { id: metaIds.juno, name: 'Juno' }
const activity = { channelId: metaIds.room, threadId: metaIds.thread }

/** The eight automation states, as the conversation record carries them. */
export const automationStates = {
  off: automationOff(),
  on: { state: 'on', agent: juno, mode: 'auto', detail: null, activity, canResume: false },
  on_draft: { state: 'on', agent: juno, mode: 'draft', detail: null, activity, canResume: false },
  working: { state: 'working', agent: juno, mode: 'auto', detail: null, activity, canResume: false },
  awaiting_approval: { state: 'awaiting_approval', agent: juno, mode: 'draft', detail: null, activity, canResume: false },
  paused_by_person: { state: 'paused_by_person', agent: juno, mode: 'auto', detail: null, activity, canResume: true },
  paused_by_agent: {
    state: 'paused_by_agent', agent: juno, mode: 'auto',
    detail: 'Customer wants a refund for order 1182 and asked for a manager',
    activity, canResume: true,
  },
  paused_limit: { state: 'paused_limit', agent: juno, mode: 'auto', detail: null, activity, canResume: true },
  paused_authority: { state: 'paused_authority', agent: juno, mode: 'auto', detail: null, activity, canResume: false },
}

/** Reply windows relative to the suite's fixed clock. */
export const replyWindows = {
  open: { state: 'open', closesAt: at(27 * HOUR + 2 * MINUTE), extended: false },
  closing: { state: 'open', closesAt: at(40 * MINUTE), extended: false },
  extended: { state: 'open', closesAt: at(4 * 24 * HOUR - 2 * HOUR), extended: true },
  closed: { state: 'closed', closesAt: at(-2 * HOUR), extended: false },
}

const metaEndpoint = (id, provider, overrides = {}) => ({
  id,
  label: 'Harbour Books',
  address: provider === 'facebook' ? 'facebook.com/harbourbooks' : '@harbourbooks',
  provider,
  teamId: metaIds.teamSupport,
  mailboxConnectionId: null,
  status: 'active',
  canRead: true, canReply: true, canSync: true, canManage: true,
  historyComplete: true, historyTruncated: false,
  activatedAt: at(-3 * 24 * HOUR),
  health: 'healthy', syncHealthCode: 'healthy',
  lastSyncAttemptAt: at(-5 * MINUTE), lastSyncedAt: at(-5 * MINUTE),
  repliesEnabled: true, canDisconnect: true, canManageAgents: true,
  connection: { status: 'active', lastVerifiedAt: at(-5 * MINUTE) },
  roomChannelId: provider === 'facebook' ? metaIds.room : null,
  ...overrides,
})

const message = (fields) => ({
  streamId: null, authorUserId: null, deliveryState: null, replyDisposition: null,
  authorKind: 'customer', attachments: [], deletedByCustomer: false, deliveryErrorCode: null,
  deliveredAt: null, readAt: null,
  ...fields,
})

const danaMessages = () => [
  message({
    id: 'b0000000-0000-4000-8000-000000000001', streamId: metaIds.danaStream, kind: 'inbound',
    body: 'Hi! Is the signed copy of The Quiet Tide still in stock?', occurredAt: at(-3 * HOUR),
    authorLabel: 'Dana Whitfield', replyDisposition: 'replied',
  }),
  message({
    id: 'b0000000-0000-4000-8000-000000000002', streamId: metaIds.danaStream, kind: 'outbound',
    body: 'We open at 9 tomorrow if you want to come by.', occurredAt: at(-170 * MINUTE),
    authorLabel: 'Harbour Books', authorKind: 'provider', deliveryState: 'sent',
    deliveredAt: at(-169 * MINUTE), readAt: at(-160 * MINUTE),
  }),
  // The files Nessie kept: two photos, a receipt, and one it could not fetch.
  message({
    id: fileIds.message, streamId: metaIds.danaStream, kind: 'inbound',
    body: 'Here is my receipt, and the copy I saw on your shelf.', occurredAt: at(-160 * MINUTE),
    authorLabel: 'Dana Whitfield', replyDisposition: 'replied', attachments: filesMessageAttachments(),
  }),
  message({
    id: 'b0000000-0000-4000-8000-000000000003', streamId: metaIds.danaStream, kind: 'inbound',
    body: '', occurredAt: at(-2 * HOUR), authorLabel: 'Dana Whitfield', replyDisposition: 'replied',
    attachments: [{ kind: 'image' }, { kind: 'image' }, { kind: 'audio' }],
  }),
  message({
    id: 'b0000000-0000-4000-8000-000000000004', streamId: metaIds.danaStream, kind: 'inbound',
    body: '', occurredAt: at(-110 * MINUTE), authorLabel: 'Dana Whitfield',
    deletedByCustomer: true, replyDisposition: 'no_reply_needed',
  }),
  message({
    id: 'b0000000-0000-4000-8000-000000000005', streamId: metaIds.danaStream, kind: 'outbound',
    body: 'Yes — we still have two signed copies. Shall I set one aside for you?', occurredAt: at(-100 * MINUTE),
    authorLabel: 'Juno', authorKind: 'agent', deliveryState: 'sent',
    deliveredAt: at(-99 * MINUTE), readAt: at(-96 * MINUTE),
  }),
  message({
    id: 'b0000000-0000-4000-8000-000000000006', streamId: metaIds.danaStream, kind: 'outbound',
    body: 'I have put one aside under your name.', occurredAt: at(-90 * MINUTE),
    authorLabel: 'Alex Example', authorKind: 'person', deliveryState: 'failed',
    deliveryErrorCode: 'RECIPIENT_UNAVAILABLE',
  }),
  // Two later replies: one reached her phone, one Meta has only accepted.
  message({
    id: 'b0000000-0000-4000-8000-000000000008', streamId: metaIds.danaStream, kind: 'outbound',
    body: 'We can also keep it at the counter for you.', occurredAt: at(-80 * MINUTE),
    authorLabel: 'Alex Example', authorKind: 'person', authorUserId: metaIds.user, deliveryState: 'sent',
    deliveredAt: at(-79 * MINUTE),
  }),
  message({
    id: 'b0000000-0000-4000-8000-000000000009', streamId: metaIds.danaStream, kind: 'outbound',
    body: 'Our hours are 9 to 6 on Saturday.', occurredAt: at(-70 * MINUTE),
    authorLabel: 'Alex Example', authorKind: 'person', authorUserId: metaIds.user, deliveryState: 'sent',
  }),
  message({
    id: 'b0000000-0000-4000-8000-000000000007', streamId: metaIds.danaStream, kind: 'inbound',
    body: 'Great, can you hold one for me until Saturday? 📚', occurredAt: at(-20 * MINUTE),
    authorLabel: 'Dana Whitfield', replyDisposition: 'needs_reply',
  }),
]

const conversation = (fields) => ({
  state: 'needs_reply', assignedUserId: null, assignedUserLabel: null,
  oldestNeedsReplyAt: fields.latestMessageAt, resolutionOutcome: null, revision: 3,
  automation: automationOff(),
  // No Meta customer has a contact yet: the tile's seed is their Page-scoped address.
  contactId: null, customerSeed: `${fields.provider}-customer-${fields.id.slice(-4)}`,
  // The Inbox row previews the latest message: the customer's, in these fixtures.
  latestMessage: { kind: 'inbound', preview: fields.topic, occurredAt: fields.latestMessageAt },
  latestDelivery: null,
  ...fields,
})

const connectAccount = (overrides = {}) => ({ available: true, reason: null, endpointId: null, ...overrides })

/** The Pages a connect attempt can return, one set per state the screen has. */
export const sessionPages = {
  one: [{
    pageId: '100200300', pageName: 'Harbour Books',
    facebook: connectAccount(), instagram: { ...connectAccount(), username: 'harbourbooks' },
  }],
  three: [
    {
      pageId: '100200300', pageName: 'Harbour Books',
      facebook: connectAccount({ endpointId: metaIds.facebook }),
      instagram: { ...connectAccount(), username: 'harbourbooks' },
    },
    { pageId: '100200301', pageName: 'Harbour Books Café', facebook: connectAccount(), instagram: null },
    {
      pageId: '100200302', pageName: 'Tidewater Press — Ørestad & Kraków',
      facebook: connectAccount({ available: false, reason: 'connected_elsewhere' }),
      instagram: { ...connectAccount({ available: false, reason: 'missing_permission' }), username: 'tidewater.press' },
    },
  ],
  noTask: [{
    pageId: '100200303', pageName: 'Harbour Books Events',
    facebook: connectAccount({ available: false, reason: 'missing_page_task' }),
    instagram: { ...connectAccount(), username: 'harbourbooks.events' },
  }],
}

export const sessionTeams = {
  two: [{ id: metaIds.teamSupport, name: 'Support' }, { id: metaIds.teamSales, name: 'Sales' }],
  one: [{ id: metaIds.teamSupport, name: 'Support' }],
  none: [],
}

export const createMetaState = () => {
  const endpoints = {
    facebook: metaEndpoint(metaIds.facebook, 'facebook'),
    instagram: metaEndpoint(metaIds.instagram, 'instagram'),
  }
  const conversations = new Map([
    [metaIds.dana, conversation({
      id: metaIds.dana, topic: 'Hi! Is the signed copy of The Quiet Tide still in stock?',
      endpointId: metaIds.facebook, customerLabel: 'Dana Whitfield', provider: 'facebook',
      latestMessageAt: at(-20 * MINUTE), automation: automationStates.on,
    })],
    [metaIds.zoe, conversation({
      id: metaIds.zoe, topic: 'Liefert ihr auch nach Berlin?', endpointId: metaIds.instagram,
      customerLabel: 'Zoë Müller', provider: 'instagram', latestMessageAt: at(-45 * MINUTE),
      automation: automationStates.paused_by_agent,
    })],
    [metaIds.hanako, conversation({
      id: metaIds.hanako, topic: '営業時間を教えてください', endpointId: metaIds.facebook,
      customerLabel: '山田 花子', provider: 'facebook', latestMessageAt: at(-26 * HOUR),
      automation: automationStates.working,
    })],
    [metaIds.lukasz, conversation({
      id: metaIds.lukasz, topic: 'hej macie jeszcze ta ksiazke?? pls', endpointId: metaIds.instagram,
      customerLabel: 'Łukasz', provider: 'instagram', latestMessageAt: at(-50 * HOUR),
      assignedUserId: metaIds.user, assignedUserLabel: 'Alex Example', automation: automationStates.paused_by_person,
    })],
    [metaIds.nameless, conversation({
      id: metaIds.nameless, topic: 'Photo', endpointId: metaIds.facebook, customerLabel: '',
      provider: 'facebook', latestMessageAt: at(-4 * 24 * HOUR), automation: automationOff(),
      // A message with no words: the row says what it carried.
      latestMessage: {
        kind: 'inbound', preview: '(Story mention)', occurredAt: at(-4 * 24 * HOUR), attachment: 'story_mention',
      },
    })],
    // Answered last, and the customer has seen the answer: the row draws its ticks.
    [metaIds.marta, conversation({
      id: metaIds.marta, topic: 'Czy mogę odebrać zamówienie w sobotę?', endpointId: metaIds.facebook,
      customerLabel: 'Marta Nowak', provider: 'facebook', latestMessageAt: at(-5 * MINUTE),
      state: 'waiting_on_customer', oldestNeedsReplyAt: null, automation: automationOff(),
      latestMessage: { kind: 'outbound', preview: 'Tak, do zobaczenia w sobotę!', occurredAt: at(-5 * MINUTE) },
      latestDelivery: { deliveryState: 'sent', deliveredAt: at(-4 * MINUTE), readAt: at(-2 * MINUTE) },
    })],
  ])
  const streams = new Map([
    [metaIds.dana, { id: metaIds.danaStream, name: 'Dana Whitfield', endpointId: metaIds.facebook, provider: 'facebook' }],
    [metaIds.zoe, { id: metaIds.zoeStream, name: 'Zoë Müller', endpointId: metaIds.instagram, provider: 'instagram' }],
    [metaIds.hanako, { id: metaIds.hanakoStream, name: '山田 花子', endpointId: metaIds.facebook, provider: 'facebook' }],
    [metaIds.lukasz, { id: metaIds.lukaszStream, name: 'Łukasz', endpointId: metaIds.instagram, provider: 'instagram' }],
    [metaIds.nameless, { id: metaIds.namelessStream, name: null, endpointId: metaIds.facebook, provider: 'facebook' }],
    [metaIds.marta, { id: metaIds.martaStream, name: 'Marta Nowak', endpointId: metaIds.facebook, provider: 'facebook' }],
  ])
  const windows = new Map([...conversations.keys()].map((id) => [id, replyWindows.open]))
  const messages = new Map([
    [metaIds.dana, danaMessages()],
    [metaIds.zoe, [message({
      id: 'b1000000-0000-4000-8000-000000000001', streamId: metaIds.zoeStream, kind: 'inbound',
      body: 'Liefert ihr auch nach Berlin? Und was kostet der Versand?', occurredAt: at(-45 * MINUTE),
      authorLabel: 'Zoë Müller', replyDisposition: 'needs_reply',
    })]],
    [metaIds.hanako, [message({
      id: 'b1000000-0000-4000-8000-000000000002', streamId: metaIds.hanakoStream, kind: 'inbound',
      body: 'こんにちは、営業時間を教えてください', occurredAt: at(-26 * HOUR),
      authorLabel: '山田 花子', replyDisposition: 'needs_reply',
    })]],
    [metaIds.lukasz, [message({
      id: 'b1000000-0000-4000-8000-000000000003', streamId: metaIds.lukaszStream, kind: 'inbound',
      body: 'hej macie jeszcze ta ksiazke?? pls', occurredAt: at(-50 * HOUR),
      authorLabel: 'Łukasz', replyDisposition: 'needs_reply',
    })]],
    [metaIds.nameless, [message({
      id: 'b1000000-0000-4000-8000-000000000004', streamId: metaIds.namelessStream, kind: 'inbound',
      body: '', occurredAt: at(-4 * 24 * HOUR), authorLabel: null, replyDisposition: 'needs_reply',
      attachments: [{ kind: 'story_mention' }],
    })]],
    [metaIds.marta, [message({
      id: 'b1000000-0000-4000-8000-000000000005', streamId: metaIds.martaStream, kind: 'inbound',
      body: 'Czy mogę odebrać zamówienie w sobotę?', occurredAt: at(-30 * MINUTE),
      authorLabel: 'Marta Nowak', replyDisposition: 'replied',
    }), message({
      id: 'b1000000-0000-4000-8000-000000000006', streamId: metaIds.martaStream, kind: 'outbound',
      body: 'Tak, do zobaczenia w sobotę!', occurredAt: at(-5 * MINUTE), authorLabel: 'Alex Example',
      authorKind: 'person', authorUserId: metaIds.user, deliveryState: 'sent',
      deliveredAt: at(-4 * MINUTE), readAt: at(-2 * MINUTE),
    })]],
  ])
  let status = { configured: true, humanAgentWindow: false }
  let startRefusal = null
  let session = {
    id: metaIds.session, status: 'authorized', failureCode: null,
    pages: sessionPages.three, teams: sessionTeams.two,
  }
  let completeRefusal = null
  let repliesRefusal = null
  let replyRefusal = null
  let agentRefusal = null
  let agents = []
  // What the reader told the customer it saw: the message ids it posted, in order.
  const seen = []
  let candidates = [
    { agentId: metaIds.juno, name: 'Juno', visibility: 'team' },
    { agentId: metaIds.mira, name: 'Mira', visibility: 'team' },
    { agentId: metaIds.otto, name: 'Otto', visibility: 'team' },
  ]

  const endpointById = (id) => Object.values(endpoints).find((endpoint) => endpoint.id === id)
  const setEndpoint = (id, patch) => {
    const key = id === metaIds.facebook ? 'facebook' : 'instagram'
    endpoints[key] = { ...endpoints[key], ...patch }
  }
  const detail = (id) => {
    const summary = conversations.get(id)
    const stream = streams.get(id)
    const limit = stream.provider === 'facebook'
      ? { unit: 'characters', max: 2000 } : { unit: 'utf8_bytes', max: 1000 }
    return {
      conversation: {
        ...summary, sendFenceRevision: 2,
        // A person replies on a Meta conversation once they have claimed it, as with email.
        permissions: {
          canRead: true, canNote: true, canClaim: true, canAssign: true, canUpdateState: true,
          canReply: summary.assignedUserId === metaIds.user, canManage: true,
        },
        streams: [{
          id: stream.id, endpointId: stream.endpointId, subject: null, identityId: null,
          customerAddress: `${stream.provider}-customer-${id.slice(-4)}`, provider: stream.provider,
          customerDisplayName: stream.name, replyWindow: windows.get(id), replyLimit: limit,
        }],
        contact: null,
      },
      messages: messages.get(id),
    }
  }

  return {
    endpoints: () => Object.values(endpoints),
    conversations: () => [...conversations.values()],
    endpointById,
    hasConversation: (id) => conversations.has(id),
    detail,
    status: () => status,
    session: () => session,
    // The activity room outlives the agents in it: its history stays readable.
    agents: () => ({ agents, roomChannelId: endpoints.facebook.roomChannelId }),
    candidates: () => ({
      agents: candidates.filter((candidate) => !agents.some((agent) => agent.agentId === candidate.agentId)),
    }),
    // Setters a runner uses to move one piece of state.
    setStatus: (next) => { status = { ...status, ...next } },
    setStartRefusal: (refusal) => { startRefusal = refusal },
    takeStartRefusal: () => startRefusal,
    setSession: (next) => { session = { ...session, ...next } },
    setCompleteRefusal: (refusal) => { completeRefusal = refusal },
    takeCompleteRefusal: () => { const refusal = completeRefusal; completeRefusal = null; return refusal },
    setRepliesRefusal: (refusal) => { repliesRefusal = refusal },
    takeRepliesRefusal: () => { const refusal = repliesRefusal; repliesRefusal = null; return refusal },
    setReplyRefusal: (refusal) => { replyRefusal = refusal },
    takeReplyRefusal: () => { const refusal = replyRefusal; replyRefusal = null; return refusal },
    setAgentRefusal: (refusal) => { agentRefusal = refusal },
    takeAgentRefusal: () => { const refusal = agentRefusal; agentRefusal = null; return refusal },
    setAgents: (next) => { agents = next },
    setAgent: (agentId, mode) => {
      const known = candidates.find((candidate) => candidate.agentId === agentId)
      const current = agents.find((agent) => agent.agentId === agentId)
      agents = current
        ? agents.map((agent) => agent.agentId === agentId ? { ...agent, mode, authorized: true } : agent)
        : [...agents, { agentId, name: known?.name ?? 'Agent', visibility: 'team', mode, authorized: true }]
    },
    removeAgent: (agentId) => { agents = agents.filter((agent) => agent.agentId !== agentId) },
    setCandidates: (next) => { candidates = next },
    setEndpoint,
    setConversation: (id, patch) => { conversations.set(id, { ...conversations.get(id), ...patch }) },
    setAutomation: (id, key) => {
      const summary = conversations.get(id)
      conversations.set(id, { ...summary, automation: automationStates[key] })
    },
    setReplyWindow: (id, key) => { windows.set(id, replyWindows[key]) },
    addMessage: (id, fields) => { messages.set(id, [...messages.get(id), message(fields)]) },
    markSeen: (id, messageId) => {
      const told = !seen.some((entry) => entry.id === id && entry.messageId === messageId)
      seen.push({ id, messageId })
      return told
    },
    seenCalls: () => [...seen],
    /** A retried message's given-up files are on their way again. */
    markFilesPending: (messageId) => {
      for (const [id, list] of messages) {
        messages.set(id, list.map((item) => item.id !== messageId ? item : {
          ...item,
          attachments: item.attachments.map((entry) => entry.fetch === 'failed' ? { ...entry, fetch: 'pending' } : entry),
        }))
      }
    },
    bumpRevision: (id) => {
      const summary = conversations.get(id)
      conversations.set(id, { ...summary, revision: summary.revision + 1 })
      return summary.revision + 1
    },
  }
}
