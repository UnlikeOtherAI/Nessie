// Facebook Page and Instagram state for the Clients browser suites: the two
// Meta channels, their conversations, the connect attempt and each channel's
// agents, answered as the API lane's routes answer them
// (docs/plans/2026-09-28-comms/meta-channels.md §7-§9, meta-channel-agents.md §2).
// Every value here is what those routes send; a setter moves one piece of
// state so a runner can photograph each screen in each state.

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
  thread: 'e0000000-0000-4000-8000-000000000001',
  user: '77777777-7777-4777-8777-777777777777',
}

const MINUTE = 60_000
const HOUR = 60 * MINUTE
export const META_NOW = '2026-09-28T10:30:00.000Z'
const at = (offsetMs) => new Date(Date.parse(META_NOW) + offsetMs).toISOString()

export const automationOff = () => ({
  state: 'off', agent: null, mode: null, detail: null, activity: null, canResume: false,
  triggerNotice: null, triggerHealthReason: null,
})

const juno = { id: metaIds.juno, name: 'Juno' }
const activity = { channelId: metaIds.room, threadId: metaIds.thread }

/** One automation state, as the conversation record carries it. */
const automation = (state, fields = {}) => ({
  state, agent: juno, mode: 'automatic', detail: null, activity, canResume: false,
  triggerNotice: null, triggerHealthReason: null, ...fields,
})

/** The eight automation states, as the conversation record carries them. */
export const automationStates = {
  off: automationOff(),
  on: automation('on'),
  on_suggest: automation('on', { mode: 'suggest' }),
  working: automation('working'),
  awaiting_approval: automation('awaiting_approval', { mode: 'suggest' }),
  paused_by_person: automation('paused_by_person', { canResume: true }),
  paused_by_agent: automation('paused_by_agent', {
    detail: 'Customer wants a refund for order 1182 and asked for a manager', canResume: true,
  }),
  paused_limit: automation('paused_limit', { canResume: true }),
  // The channel's trigger was stopped by its health: no responder, the agent still named.
  trigger_paused: automation('trigger_paused', {
    mode: null, triggerHealthReason: 'internal_event_authority_lost',
    triggerNotice: 'The person who chose this agent no longer manages this channel.',
  }),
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
  // Connected with the comment permissions: the page offers the comment agent's chooser.
  commentsAllowed: true,
  ...overrides,
})

const message = (fields) => ({
  streamId: null, authorUserId: null, deliveryState: null, replyDisposition: null,
  authorKind: 'customer', attachments: [], deletedByCustomer: false, deliveryErrorCode: null,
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
  }),
  message({
    id: 'b0000000-0000-4000-8000-000000000006', streamId: metaIds.danaStream, kind: 'outbound',
    body: 'I have put one aside under your name.', occurredAt: at(-90 * MINUTE),
    authorLabel: 'Alex Example', authorKind: 'person', deliveryState: 'failed',
    deliveryErrorCode: 'RECIPIENT_UNAVAILABLE',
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
  ...fields,
})

/** A responding agent as the channel page reads it: live, by Alex, its trigger's page readable. */
export const respondingAgentRecord = (fields) => ({
  triggerId: `b2000000-0000-4000-8000-${fields.agentId.slice(-12)}`,
  visibility: 'team', instructions: null, state: 'live', healthReason: null, healthDetail: null,
  installedBy: { userId: metaIds.user, authorized: true },
  triggerPath: `/admin/automations/triggers/b2000000-0000-4000-8000-${fields.agentId.slice(-12)}`,
  ...fields,
})

/** A comment agent as the channel page reads it: live, by Alex, its `social.page_comment` trigger's page readable. */
export const commentAgentRecord = (fields) => ({
  triggerId: `b3000000-0000-4000-8000-${fields.agentId.slice(-12)}`,
  visibility: 'team', mode: 'suggest', instructions: null, state: 'live', healthReason: null, healthDetail: null,
  installedBy: { userId: metaIds.user, authorized: true },
  triggerPath: `/admin/automations/triggers/b3000000-0000-4000-8000-${fields.agentId.slice(-12)}`,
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
    })],
  ])
  const streams = new Map([
    [metaIds.dana, { id: metaIds.danaStream, name: 'Dana Whitfield', endpointId: metaIds.facebook, provider: 'facebook' }],
    [metaIds.zoe, { id: metaIds.zoeStream, name: 'Zoë Müller', endpointId: metaIds.instagram, provider: 'instagram' }],
    [metaIds.hanako, { id: metaIds.hanakoStream, name: '山田 花子', endpointId: metaIds.facebook, provider: 'facebook' }],
    [metaIds.lukasz, { id: metaIds.lukaszStream, name: 'Łukasz', endpointId: metaIds.instagram, provider: 'instagram' }],
    [metaIds.nameless, { id: metaIds.namelessStream, name: null, endpointId: metaIds.facebook, provider: 'facebook' }],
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
  /** The channel's responding agent, as `GET /api/comms/endpoints/:id/agent` answers it. */
  let respondingAgent = null
  let candidates = [
    { agentId: metaIds.juno, name: 'Juno', visibility: 'team' },
    { agentId: metaIds.mira, name: 'Mira', visibility: 'team' },
    { agentId: metaIds.otto, name: 'Otto', visibility: 'team' },
  ]
  /** The channel's comment agent, as `GET /api/comms/endpoints/:id/comment-agent` answers it. */
  let commentAgent = null
  let commentAgentRefusal = null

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
          canReply: summary.assignedUserId === metaIds.user,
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
    // The activity room outlives the agent in it: its history stays readable.
    respondingAgent: () => ({ agent: respondingAgent, roomChannelId: endpoints.facebook.roomChannelId }),
    candidates: () => ({
      agents: candidates.filter((candidate) =>
        !(respondingAgent?.state === 'live' && respondingAgent.agentId === candidate.agentId)),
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
    setRespondingAgent: (next) => { respondingAgent = next },
    /** A Save: the chosen agent answers, live, in this mode — replacing whoever answered before. */
    chooseAgent: ({ agentId, mode, instructions }) => {
      const known = candidates.find((candidate) => candidate.agentId === agentId)
      const same = respondingAgent?.agentId === agentId
      respondingAgent = respondingAgent && same
        ? {
            ...respondingAgent, mode,
            instructions: instructions === undefined ? respondingAgent.instructions : instructions,
            state: 'live', healthReason: null, healthDetail: null,
            installedBy: { userId: metaIds.user, authorized: true },
          }
        : respondingAgentRecord({ agentId, name: known?.name ?? 'Agent', mode, instructions: instructions ?? null })
      return respondingAgent
    },
    stopAgent: () => {
      if (respondingAgent?.state !== 'live') return false
      respondingAgent = { ...respondingAgent, state: 'paused' }
      return true
    },
    setCandidates: (next) => { candidates = next },
    commentAgent: () => ({ agent: commentAgent }),
    // Nobody is offered while one answers: the server refuses a second.
    commentCandidates: () => ({
      agents: commentAgent?.state === 'live' ? [] : candidates.filter((candidate) => candidate.agentId !== commentAgent?.agentId),
    }),
    setCommentAgent: (next) => { commentAgent = next },
    setCommentAgentRefusal: (refusal) => { commentAgentRefusal = refusal },
    /** The refusal a runner asked for, else the server's own: another agent while one answers. */
    takeCommentAgentRefusal: ({ agentId }) => {
      const refusal = commentAgentRefusal
      commentAgentRefusal = null
      if (refusal) return refusal
      return commentAgent?.state === 'live' && commentAgent.agentId !== agentId
        ? { code: 'RESPONDER_EXISTS', status: 409, details: { agentName: commentAgent.name } }
        : null
    },
    /** A Save: the chosen agent answers the comments, live, in this mode. */
    chooseCommentAgent: ({ agentId, mode, instructions }) => {
      const known = candidates.find((candidate) => candidate.agentId === agentId)
      commentAgent = commentAgent?.agentId === agentId
        ? {
            ...commentAgent, mode,
            instructions: instructions === undefined ? commentAgent.instructions : instructions,
            state: 'live', healthReason: null, healthDetail: null,
            installedBy: { userId: metaIds.user, authorized: true },
          }
        : commentAgentRecord({ agentId, name: known?.name ?? 'Agent', mode, instructions: instructions ?? null })
      return commentAgent
    },
    stopCommentAgent: () => {
      if (commentAgent?.state !== 'live') return false
      commentAgent = { ...commentAgent, state: 'paused' }
      return true
    },
    setEndpoint,
    setConversation: (id, patch) => { conversations.set(id, { ...conversations.get(id), ...patch }) },
    setAutomation: (id, key) => {
      const summary = conversations.get(id)
      conversations.set(id, { ...summary, automation: automationStates[key] })
    },
    setReplyWindow: (id, key) => { windows.set(id, replyWindows[key]) },
    addMessage: (id, fields) => { messages.set(id, [...messages.get(id), message(fields)]) },
    bumpRevision: (id) => {
      const summary = conversations.get(id)
      conversations.set(id, { ...summary, revision: summary.revision + 1 })
      return summary.revision + 1
    },
  }
}
