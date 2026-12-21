import { contactCrmSchema, contactCrmCatalog } from './contact-crm.mjs'
import { CUSTOMER_PICTURE_URL, respondCustomerPicture } from './customer-pictures.mjs'
import { createMailFixtures } from '../connected-mail/fixtures.mjs'
import { createMetaState } from './meta-fixtures.mjs'
import { respondMeta } from './meta-routes.mjs'
import { createFileState, respondFiles } from './attachment-fixtures.mjs'

// The suite asks for the picture checks from here, beside the fixture that serves them.
export { assertCustomerPictures } from './customer-pictures.mjs'

const now = '2026-09-28T10:30:00.000Z'
const ids = {
  conversation: '11111111-1111-4111-8111-111111111111',
  endpoint: '22222222-2222-4222-8222-222222222222',
  mailbox: '33333333-3333-4333-8333-333333333333',
  stream: '44444444-4444-4444-8444-444444444444',
  inbound: '55555555-5555-4555-8555-555555555555',
  older: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
  // The shell's signed-in person (connected-mail fixtures), so Alex is "me".
  user: '66666666-6666-4666-8666-666666666666',
  team: '88888888-8888-4888-8888-888888888888',
  otherTeam: '88888888-8888-4888-8888-888888888889',
  space: '99999999-9999-4999-8999-999999999999',
  reply: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  colleague: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
  offlineColleague: 'dddddddd-dddd-4ddd-8ddd-ddddddddddd2',
  contact: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
  identity: 'ffffffff-ffff-4fff-8fff-fffffffffff1',
}

// A conversation's history across three days: a grouped customer run with a
// body over twelve lines, a note, and a reply in every delivery state.
const message = (number) => `cccccccc-cccc-4ccc-8ccc-${String(number).padStart(12, '0')}`
const staff = { authorLabel: 'Alex Example', authorUserId: ids.user, replyDisposition: null }
const customer = { authorLabel: 'Casey Morgan', authorUserId: null, deliveryState: null, streamId: ids.stream }
const history = () => [
  { ...customer, id: message(1), kind: 'inbound', occurredAt: '2026-09-26T09:02:00.000Z', replyDisposition: 'replied',
    body: 'Hello! We are planning the spring launch and have a few questions.' },
  { ...customer, id: message(2), kind: 'inbound', occurredAt: '2026-09-26T09:04:00.000Z', replyDisposition: 'replied',
    body: Array.from({ length: 14 }, (_, index) => `${index + 1}. Question about pallet ${index + 1}`).join('\n') },
  { ...staff, id: message(3), kind: 'outbound', streamId: ids.stream, deliveryState: 'sent',
    occurredAt: '2026-09-26T11:20:00.000Z', body: 'Thanks, Casey. Here is where the launch stands today.' },
  { ...staff, id: message(4), kind: 'note', streamId: null, deliveryState: null, occurredAt: '2026-09-26T11:25:00.000Z',
    body: 'Maya owns launch dates; check with her before promising anything.' },
  { ...staff, id: message(5), kind: 'outbound', streamId: ids.stream, deliveryState: 'delivery_unknown',
    occurredAt: '2026-09-27T15:00:00.000Z', body: 'Following up with the shipping schedule.' },
  { ...staff, id: message(6), kind: 'outbound', streamId: ids.stream, deliveryState: 'failed',
    occurredAt: '2026-09-27T15:40:00.000Z', body: 'Resending the schedule as a list.' },
  { ...staff, id: message(7), kind: 'outbound', streamId: ids.stream, deliveryState: 'sent',
    occurredAt: '2026-09-28T08:00:00.000Z', body: 'The schedule is below.' },
  { ...staff, id: message(8), kind: 'outbound', streamId: ids.stream, deliveryState: 'dispatching',
    occurredAt: '2026-09-28T08:01:00.000Z', body: 'One more detail on the pallets.' },
  { ...staff, id: message(9), kind: 'outbound', streamId: ids.stream, deliveryState: 'pending',
    occurredAt: '2026-09-28T08:02:00.000Z', body: 'And the customs forms.' },
]

/** The Inbox's three orders over whatever rows the fixture holds. */
const ordered = (rows, sort) => {
  const time = (value) => (value ? Date.parse(value) : null)
  const key = sort === 'waiting' ? 'oldestNeedsReplyAt' : 'latestMessageAt'
  const direction = sort === 'newest' ? -1 : 1
  return [...rows].sort((left, right) => {
    const a = time(left[key])
    const b = time(right[key])
    if (a === null || b === null) return a === b ? 0 : a === null ? 1 : -1
    return (a - b) * direction
  })
}

// The organisation's presence read: Alex (the signed-in person) online, Sofia
// away, Bram offline since yesterday evening — each with when it began.
const presenceEntry = (userId, state, since) => ({
  userId, state, manualState: null, statusId: null, statusEmoji: null, statusLabel: null, since,
})
const presence = {
  users: [
    presenceEntry(ids.user, 'online', '2026-09-28T08:15:00.000Z'),
    presenceEntry(ids.colleague, 'away', '2026-09-28T09:40:00.000Z'),
    presenceEntry(ids.offlineColleague, 'offline', '2026-09-27T17:05:00.000Z'),
  ],
}

const json = (route, data, status = 200) => route.fulfill({
  body: JSON.stringify({ data }), contentType: 'application/json', status,
})

// What the API sends for an email channel in the fields the Facebook and
// Instagram contract added: no Meta connection, no agents, no reply window.
const emailEndpointFields = (status) => ({
  repliesEnabled: status === 'active', canDisconnect: false, canManageAgents: false,
  connection: null, roomChannelId: null,
})
const automationOff = {
  state: 'off', agent: null, mode: null, detail: null, activity: null, canResume: false,
}
const messageFields = (authorKind) => ({
  authorKind, attachments: [], deletedByCustomer: false, deliveryErrorCode: null, translationSource: null,
})

/**
 * `meta: true` adds the Facebook and Instagram channels and their
 * conversations; without it the install is email-only, as it was before, and
 * Facebook & Instagram reads as not set up on this server.
 */
export const createCommsFixtures = ({ meta: withMeta = false, mailAccountIds } = {}) => {
  const shell = createMailFixtures({ accountIds: mailAccountIds })
  const calls = []
  const meta = createMetaState()
  const files = createFileState()
  if (!withMeta) meta.setStatus({ configured: false })
  let mailboxesAvailable = true
  const savedDrafts = []
  let endpoint = {
    id: ids.endpoint, label: 'Support', address: 'support@example.com', provider: 'email',
    teamId: ids.team, status: 'active', canRead: true, canReply: true, canSync: true,
    canManage: true, historyComplete: true, historyTruncated: false, activatedAt: now,
    mailboxConnectionId: ids.endpoint, health: 'healthy', syncHealthCode: 'healthy',
    lastSyncAttemptAt: now, lastSyncedAt: now, ...emailEndpointFields('active'),
  }
  let enrolled = null
  let monitorUserId = null
  let grants = [{ userId: ids.user, displayName: 'Alex Example', role: 'manager' }]
  // `customerLabel` is the stream's display name when it has one, as below.
  // Casey has two messages this person has not read, and is a customer in the
  // team's CRM; opening the conversation reads them.
  let conversation = {
    id: ids.conversation, topic: 'Launch checklist', endpointId: ids.endpoint, provider: 'email',
    customerLabel: 'Casey Morgan', contactId: ids.contact, customerSeed: ids.contact,
    pictureUrl: CUSTOMER_PICTURE_URL, state: 'needs_reply', assignedUserId: null,
    latestMessage: { kind: 'inbound', preview: 'Please check the launch page.', occurredAt: now },
    assignedUserLabel: null, latestMessageAt: now, oldestNeedsReplyAt: now,
    resolutionOutcome: null, revision: 1, provider: 'email', automation: automationOff,
    unreadCount: 2, lifecycle: { key: 'customer', label: 'Customer' },
  }
  let messages = [...history(), {
    id: ids.inbound, streamId: ids.stream, kind: 'inbound',
    body: 'Please check https://example.com/' + 'very-long-unbroken-path-'.repeat(12),
    occurredAt: now, authorLabel: 'Casey Morgan', authorUserId: null, deliveryState: null,
    replyDisposition: 'needs_reply', ...messageFields('customer'),
  }]
  let crmSaveRefusal = null
  // The conversation's contact: one email identity, no CRM record yet.
  const contact = {
    id: ids.contact, teamId: ids.team, label: 'Casey Morgan', seed: ids.contact, pictureUrl: CUSTOMER_PICTURE_URL,
    providers: ['email'],
    channels: [{ provider: 'email', senderKey: 'casey@acme.example', handle: null,
      endpoints: [{ id: ids.endpoint, label: 'Support' }] }],
    identityCount: 1, recordLink: null, lifecycle: null, email: 'casey@acme.example', phone: null,
    openConversations: 1, hasOpenSuggestion: false, lastSeenAt: now,
  }
  const customer = {
    key: { provider: 'hubspot', orgId: 'portal-123', teamId: 'portal-123', recordId: 'contact-12' },
    displayName: 'Casey Morgan', companyLabel: 'Acme', lifecycle: 'Customer',
    ownerLabel: 'Maya', sourceVersion: '2', fetchedAt: now,
  }
  const replySpace = {
    id: ids.space, ownerAgentId: null, name: 'Client answers', description: null,
    metadata: null, writeRestricted: false, memberUserIds: [], memberAgentIds: [],
    canWrite: true, canManageAccess: true, organizationId: ids.mailbox,
    projectId: ids.mailbox, teamId: ids.team, channelId: null, threadId: null,
    userId: null, visibility: 'team', sensitivityTier: 'normal', privateToAgentId: null,
    createdBy: ids.user, deletedAt: null, sourceRef: `kb://first-party/spaces/${ids.space}`,
    visibilityReason: 'team', policyChainTrace: [], createdAt: now, updatedAt: now,
  }
  const savedReply = {
    id: ids.reply, spaceId: ids.space, kind: 'document', title: 'Launch update',
    summary: 'A reviewed reply about launch dates.', status: 'published',
    labels: ['comms-saved-reply'], publishedVersion: { body: 'We will share the launch date when it is confirmed.' },
  }
  const respond = async (route, request) => {
    const url = new URL(request.url())
    const { pathname } = url
    const method = request.method()
    const picture = respondCustomerPicture(route, pathname)
    if (picture) return picture
    if (pathname === '/api/auth/accounts' && method === 'GET') {
      return json(route, { accounts: [] })
    }
    // Saved replies reads the decorated directory contract, not bare TeamRecord rows.
    if (pathname === '/api/v1/identity/teams' && method === 'GET') return json(route, [{
      id: ids.team, name: 'Support', projectId: ids.mailbox, callProvider: 'jitsi', createdAt: now,
      memberCount: 3, externallyManaged: false,
      callProviderAvailability: { google_meet: false, jitsi: false, microsoft_teams: false },
    }, {
      id: ids.otherTeam, name: 'Billing', projectId: ids.mailbox, callProvider: 'jitsi', createdAt: now,
      memberCount: 1, externallyManaged: false,
      callProviderAvailability: { google_meet: false, jitsi: false, microsoft_teams: false },
    }])
    if (pathname === '/api/v1/knowledge/spaces' && method === 'GET') {
      return route.fulfill({ body: JSON.stringify({ data: [replySpace], meta: {
        hasMore: false, nextCursor: null, prevCursor: null, total: 1,
      } }), contentType: 'application/json', status: 200 })
    }
    if (pathname === '/api/v1/knowledge/search' && method === 'POST') {
      return route.fulfill({ body: JSON.stringify({ data: [{ page: savedReply, snippet: savedReply.summary }], meta: {
        hasMore: false, nextCursor: null, prevCursor: null,
      } }), contentType: 'application/json', status: 200 })
    }
    if (pathname === `/api/v1/knowledge/pages/${ids.reply}` && method === 'GET') {
      return json(route, savedReply)
    }
    if (pathname === `/api/v1/knowledge/spaces/${ids.space}/pages` && method === 'POST') {
      const draft = JSON.parse(request.postData())
      savedDrafts.push(draft)
      return json(route, { ...savedReply, id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
        title: draft.title, status: 'draft', body: draft.body, publishedVersion: null })
    }
    if (pathname === '/api/v1/comms/mailbox-connections' && method === 'GET') return json(route, {
      connections: [{ id: ids.mailbox, teamId: ids.team }],
    })
    // Clients fixtures act in Support; the shared mail fixture uses its own
    // unrelated team. Keep authenticated destination checks on this scope.
    if (pathname === '/api/auth/me') return shell.respond({
      fulfill: (options) => {
        const response = JSON.parse(options.body)
        response.data.context.teamId = ids.team
        return route.fulfill({ ...options, body: JSON.stringify(response) })
      },
    }, request)
    if (pathname.startsWith('/api/v1/comms/')) {
      calls.push({ method, pathname, body: request.postData(), search: url.search })
    }
    const fileAnswer = respondFiles({ method, pathname, request, route, state: files, meta })
    if (fileAnswer) return fileAnswer
    if (pathname === '/api/v1/identity/presence' && method === 'GET') return json(route, presence)
    // The Add channel catalogue asks whether this server has an SMS provider; the fixture server has none.
    if (pathname === '/api/v1/comms/sms-administration/status' && method === 'GET') {
      return json(route, { configured: false, quotation: 'unavailable', hostedIdentity: 'unavailable', geoPermissionManagement: 'console' })
    }
    // The Clients menu lists the reader's personal numbers; nobody here has one.
    if (pathname === '/api/v1/comms/sms/numbers' && method === 'GET') return json(route, [])
    // Two-way WhatsApp is not set up on the fixture server.
    if (pathname === '/api/v1/comms/whatsapp/status' && method === 'GET') return json(route, { configured: false })
    if (pathname === '/api/v1/comms/apple-business/status' && method === 'GET') return json(route, { label: null })
    // The Support mailbox signs its emails; the template and Alex's details are the mail shell's.
    if (pathname === `/api/v1/identity/accounts/mailbox%3A${ids.endpoint}/signature` && method === 'GET') return json(route, {
      enabled: true, agentIdentity: 'agent', contactUserId: null, agentSubtitle: null,
    })
    // A channel with no agent that drafts or replies offers the agents Nessie provides; this team has none to hire.
    if (pathname === '/api/v1/agents/recruits' && method === 'GET') return json(route, { recruits: [] })
    if (method === 'GET' && (pathname === '/api/v1/comms/calendars' || pathname === '/api/v1/comms/mail/accounts')) {
      return shell.respond(route, request)
    }
    if (!pathname.startsWith('/api/v1/comms/') || (mailAccountIds && pathname.startsWith('/api/v1/comms/mail/'))) {
      return shell.respond(route, request)
    }
    // No customer run recorded anything, and no message was flagged, unless a suite says so.
    if (/^\/api\/v1\/comms\/conversations\/[^/]+\/records$/.test(pathname) && method === 'GET') {
      return json(route, { records: [], flaggedMessageIds: [] })
    }
    const metaAnswer = respondMeta({ body: request.postData(), method, pathname, route, state: meta })
    if (metaAnswer) return metaAnswer
    if (pathname === '/api/v1/comms/endpoints' && method === 'GET') return json(route, {
      endpoints: [endpoint, ...(enrolled ? [enrolled] : []), ...(withMeta ? meta.endpoints() : [])],
      availableMailboxes: enrolled || !mailboxesAvailable ? [] : [{
        id: ids.mailbox, label: 'New support', address: 'new@example.com', teamId: ids.team,
      }],
    })
    if (pathname === '/api/v1/comms/translation/settings' && method === 'GET') return json(route, {
      teamId: ids.team, enabled: false, modelTier: null, revision: 1, canManage: true, availableTiers: [],
    })
    if (pathname === '/api/v1/comms/endpoints' && method === 'POST') {
      enrolled = { ...endpoint, id: ids.mailbox, label: 'New support', address: 'new@example.com',
        mailboxConnectionId: ids.mailbox, status: 'read_only', canReply: false,
        historyComplete: false, activatedAt: null, health: 'unavailable',
        syncHealthCode: 'not_synced', lastSyncAttemptAt: null, lastSyncedAt: null,
        ...emailEndpointFields('read_only') }
      return json(route, { id: enrolled.id })
    }
    if (pathname.endsWith('/sync') && method === 'POST') {
      if (enrolled && pathname.includes(enrolled.id)) {
        enrolled.historyComplete = true
        enrolled.lastSyncAttemptAt = now
        if (enrolled.syncHealthCode !== 'monitor_needs_reauthorization') {
          enrolled.syncHealthCode = 'healthy'
          enrolled.health = 'healthy'
          enrolled.lastSyncedAt = now
        }
      }
      return json(route, { importedThreads: 1, importedMessages: 1, historyComplete: true })
    }
    if (pathname.endsWith('/grants') && method === 'GET') return json(route, {
      grants, monitorUserId, canManage: true,
    })
    if (pathname.endsWith('/grant-candidates') && method === 'GET') return json(route, {
      users: [{ id: ids.user, displayName: 'Alex Example' }],
    })
    if (pathname.endsWith('/monitor') && method === 'PATCH') {
      monitorUserId = JSON.parse(request.postData()).monitorUserId
      return json(route, { monitorUserId })
    }
    if (pathname.endsWith('/activate') && method === 'POST') {
      enrolled = { ...enrolled, status: 'active', canReply: true, activatedAt: now,
        ...emailEndpointFields('active') }
      return json(route, { activated: true })
    }
    // The Clients menu counts and the Dashboard's four reads.
    if (pathname === '/api/v1/comms/conversations/account-attention') return json(route, [{ endpointId: ids.endpoint, count: 2 }])
    if (pathname === '/api/v1/comms/conversations/counts') {
      return json(route, { all: 3, mine: 1, assigned: 1, unassigned: 2 })
    }
    // The Inbox menu's stage queues: one open conversation in each stage.
    if (pathname === '/api/v1/comms/conversations/stage-counts') return json(route, {
      state: 'ready', stages: [{ key: 'customer', count: 1 }, { key: 'lead', count: 1 }],
    })
    if (pathname === '/api/v1/comms/overview/queue') return json(route, {
      counts: { open: 3, assigned: 1, unassigned: 2 }, page: 1, pageCount: 1,
      rows: [{
        id: ids.conversation, customerLabel: 'Casey Morgan', customerSeed: 'casey morgan', provider: 'email',
        pictureUrl: CUSTOMER_PICTURE_URL,
        latestMessage: { kind: 'inbound', preview: 'Please check the launch date.', occurredAt: now },
        oldestNeedsReplyAt: now, latestMessageAt: now, assignee: null,
      }],
    })
    if (pathname === '/api/v1/comms/overview/team') return json(route, {
      members: [
        { userId: ids.user, uoaSub: null, label: 'Alex Example', openAssigned: 1 },
        { userId: ids.offlineColleague, uoaSub: null, label: 'Bram Nowak', openAssigned: 0 },
        { userId: ids.colleague, uoaSub: null, label: 'Sofia Rossi', openAssigned: 0 },
      ],
    })
    if (pathname === '/api/v1/comms/overview/trend') {
      const days = Number(url.searchParams.get('days') ?? 14)
      return json(route, {
        days: Array.from({ length: days }, (_, index) => ({
          date: new Date(Date.UTC(2026, 8, 28 - days + 1 + index)).toISOString().slice(0, 10),
          opened: (index * 3) % 5, closed: (index * 2) % 4,
        })),
        totals: { opened: 12, closed: 9 }, previous: { opened: 10, closed: 12 },
      })
    }
    if (pathname === '/api/v1/comms/overview/stages') return json(route, {
      state: 'ready', teamId: ids.team, provider: 'hubspot',
      stages: [{ key: 'lead', label: 'Lead' }, { key: 'customer', label: 'Customer' }],
    })
    if (pathname === '/api/v1/comms/overview/lifecycle') return json(route, {
      state: 'ready', teamId: ids.team, provider: 'hubspot', total: 30,
      stages: [{ key: 'lead', label: 'Lead', count: 18 }, { key: 'customer', label: 'Customer', count: 12 }],
    })
    if (pathname === '/api/v1/comms/conversations' && method === 'GET') {
      const stage = url.searchParams.get('stage')
      return json(route, {
        conversations: ordered([conversation, {
          ...conversation, id: '99999999-9999-4999-8999-999999999991', provider: 'whatsapp',
          customerLabel: 'Morgan Ruiz', topic: 'Address update', pictureUrl: null, customerSeed: '+15550101',
          assignedUserLabel: 'Alex Example', assignedUserId: ids.user,
          latestMessage: { kind: 'outbound', preview: 'Your new address is saved for the next order.',
            occurredAt: '2026-09-27T15:15:00.000Z' },
          oldestNeedsReplyAt: '2026-09-26T07:00:00.000Z', latestMessageAt: '2026-09-27T15:15:00.000Z',
          unreadCount: 0, lifecycle: { key: 'lead', label: 'Lead' },
        }, {
          ...conversation, id: '99999999-9999-4999-8999-999999999992', provider: 'instagram',
          customerLabel: 'Jamie Chen', topic: 'Invoice question', state: 'waiting_on_customer',
          pictureUrl: null, customerSeed: 'jamie.chen',
          latestMessage: null, oldestNeedsReplyAt: null, latestMessageAt: '2026-09-25T08:00:00.000Z',
          unreadCount: 0, lifecycle: null,
        }, ...(withMeta ? meta.conversations() : [])].filter((row) => (!stage || row.lifecycle?.key === stage)
          && (url.searchParams.get('onlyUnreplied') !== 'true' || row.oldestNeedsReplyAt !== null)),
        url.searchParams.get('sort') ?? 'waiting'),
      })
    }
    if (pathname === `/api/v1/comms/conversations/${ids.conversation}` && method === 'GET') {
      // Opening the conversation reads it, as the API's read marker does.
      conversation = { ...conversation, unreadCount: 0 }
    }
    // Every conversation, email, Meta or SMS, has its CRM review done with nothing found.
    if (/^\/api\/v1\/comms\/conversations\/[^/]+\/crm-suggestions$/.test(pathname) && method === 'GET') {
      return json(route, { suggestions: [], reviewStatus: 'done' })
    }
    if (/^\/api\/v1\/comms\/conversations\/[^/]+\/tickets$/.test(pathname) && method === 'GET') {
      return json(route, { tickets: [], hidden: 0 })
    }
    // No conversation led to a service request, and no channel has a service, unless a suite says so.
    if (/^\/api\/v1\/comms\/conversations\/[^/]+\/service-requests$/.test(pathname) && method === 'GET') {
      return json(route, { requests: [] })
    }
    if (/^\/api\/v1\/comms\/endpoints\/[^/]+\/services$/.test(pathname) && method === 'GET') {
      return json(route, { services: [] })
    }
    if (pathname === `/api/v1/comms/conversations/${ids.conversation}` && method === 'GET') return json(route, {
      conversation: {
        ...conversation, sendFenceRevision: 1,
        permissions: {
          canRead: true, canNote: true, canClaim: true, canAssign: true,
          canUpdateState: true, canReply: true,
        },
        streams: [{ id: ids.stream, endpointId: ids.endpoint,
          subject: 'Launch checklist', customerAddress: 'casey@acme.example', identityId: ids.identity,
          provider: 'email', customerDisplayName: 'Casey Morgan', outboxReplyAnchorId: null,
          replyWindow: { state: 'none', closesAt: null, extended: false }, replyLimit: null }],
        contact,
      },
      messages,
      nextMessagesCursor: 'older-page',
    })
    if (pathname === `/api/v1/comms/conversations/${ids.conversation}/messages`) return json(route, {
      messages: [{ id: ids.older, streamId: ids.stream, kind: 'inbound',
        body: 'First contact on Friday.', occurredAt: '2026-09-25T08:15:00.000Z',
        authorLabel: 'Casey Morgan', authorUserId: null, deliveryState: null, replyDisposition: 'imported',
        ...messageFields('customer') }],
    })
    // By name, as the API orders them; the picker puts who is online first.
    if (pathname === '/api/v1/comms/assignees') return json(route, {
      assignees: [{ id: ids.user, displayName: 'Alex Example' },
        { id: ids.offlineColleague, displayName: 'Bram Nowak' }, { id: ids.colleague, displayName: 'Sofia Rossi' }],
    })
    if (pathname.endsWith('/claim') && method === 'POST') {
      conversation = { ...conversation, assignedUserId: ids.user,
        assignedUserLabel: 'Alex Example', revision: conversation.revision + 1 }
      return json(route, { revision: conversation.revision })
    }
    if (pathname === `/api/v1/comms/conversations/${ids.conversation}` && method === 'PATCH') {
      const body = JSON.parse(request.postData())
      const labels = { [ids.user]: 'Alex Example', [ids.colleague]: 'Sofia Rossi',
        [ids.offlineColleague]: 'Bram Nowak' }
      conversation = { ...conversation, ...('state' in body ? { state: body.state } : {}),
        ...('assignedUserId' in body ? {
          assignedUserId: body.assignedUserId, assignedUserLabel: labels[body.assignedUserId] ?? null,
        } : {}),
        revision: conversation.revision + 1 }
      return json(route, { revision: conversation.revision })
    }
    if (pathname.endsWith('/notes') && method === 'POST') {
      messages = [...messages, { id: crypto.randomUUID(), streamId: null, kind: 'note',
        body: JSON.parse(request.postData()).body, occurredAt: now,
        authorLabel: 'Alex Example', authorUserId: ids.user, deliveryState: null, replyDisposition: null,
        ...messageFields('person') }]
      return json(route, { id: messages.at(-1).id })
    }
    if (pathname.endsWith('/replies') && method === 'POST') {
      const body = JSON.parse(request.postData())
      messages = [...messages, { id: crypto.randomUUID(), streamId: body.streamId, kind: 'outbound',
        body: body.body, occurredAt: now, authorLabel: 'Alex Example', authorUserId: ids.user,
        deliveryState: 'sent', replyDisposition: null, ...messageFields('person'),
        translationSource: body.translationSource ?? null }]
      conversation = { ...conversation, revision: conversation.revision + 1,
        state: 'waiting_on_customer', oldestNeedsReplyAt: null }
      return json(route, { messageId: messages.at(-1).id, deliveryState: 'sent' })
    }
    if (pathname.endsWith('/no-reply-needed') && method === 'POST') {
      messages = messages.map((message) => message.id === ids.inbound
        ? { ...message, replyDisposition: 'no_reply_needed' } : message)
      conversation = { ...conversation, revision: conversation.revision + 1,
        state: 'resolved', oldestNeedsReplyAt: null, resolutionOutcome: 'no_action_required' }
      return json(route, { revision: conversation.revision })
    }
    if (pathname.endsWith('/no-reply-needed') && method === 'DELETE') {
      messages = messages.map((message) => message.id === ids.inbound
        ? { ...message, replyDisposition: 'needs_reply' } : message)
      conversation = { ...conversation, revision: conversation.revision + 1,
        state: 'needs_reply', oldestNeedsReplyAt: now, resolutionOutcome: null }
      return json(route, { revision: conversation.revision })
    }
    if (pathname.startsWith('/api/v1/comms/crm-records/contacts/') && pathname.endsWith('/schema'))
      return json(route, contactCrmSchema(ids.team))
    if (pathname.startsWith('/api/v1/comms/crm-profiles/') && pathname.endsWith('/catalog'))
      return json(route, contactCrmCatalog(ids.team))
    if (pathname === '/api/v1/comms/crm-authorities') return json(route, {
      catalogEntryId: ids.endpoint, deepCrmAvailable: true,
      teams: [{ id: ids.team, name: 'Support', externalOrgId: 'portal-123',
        externalTeamId: 'portal-123', canConfigure: true }],
      authorities: [{ teamId: ids.team, externalOrgId: 'portal-123',
        externalTeamId: 'portal-123', provider: 'hubspot', providerAccountId: 'portal-123',
        objectType: null, displayNameAttribute: null, emailAttribute: null }],
    })
    if (pathname === `/api/v1/comms/crm-authorities/${ids.team}` && method === 'PUT') {
      if (crmSaveRefusal) return route.fulfill({
        body: JSON.stringify({ error: { code: crmSaveRefusal.code, message: crmSaveRefusal.message,
          ...(crmSaveRefusal.details ? { details: crmSaveRefusal.details } : {}) } }),
        contentType: 'application/json',
        status: crmSaveRefusal.status,
      })
      return json(route, { teamId: ids.team, provider: JSON.parse(request.postData()).provider })
    }
    if (pathname === '/api/v1/comms/customers' && method === 'GET') return json(route, {
      records: [customer], scopes: [{ teamId: ids.team, provider: 'hubspot', status: 'ready', nextCursor: null }],
      nextCursor: null,
    })
    if (pathname.startsWith('/api/v1/comms/customers/hubspot/')) return json(route, customer)
    // Contacts: People, its counts, the contact and its (empty) suggestions.
    // People is the CRM's people: HubSpot's Casey Morgan, whom no contact is
    // linked to yet. Nobody is waiting in Not in your CRM yet unless a walk
    // asks for it (people-list.mjs does), so every other screen's menu is the
    // menu it was.
    if (pathname === '/api/v1/comms/contacts/counts') return json(route, { all: 1, unlinked: 0, suggestions: 0 })
    if (pathname === '/api/v1/comms/contacts' && method === 'GET') {
      const rows = url.searchParams.get('view') === 'unlinked' ? []
        : [{ kind: 'record', record: { ...customer, emails: ['casey@acme.example'], phones: [] },
          seed: 'hubspot:portal-123:contact-12' }]
      return json(route, { rows, meta: { hasMore: false, nextCursor: null, prevCursor: null, total: rows.length } })
    }
    if (pathname === `/api/v1/comms/contacts/${ids.contact}` && method === 'GET') {
      return json(route, { status: 'ready', contact: {
        ...contact, revision: 1, canAct: true, suggestions: [], merges: [],
        identities: [{ id: ids.identity, provider: 'email', providerScope: '', senderKey: 'casey@acme.example',
          senderLabel: 'Casey Morgan', handle: null, assignment: null,
          endpoints: [{ id: ids.endpoint, label: 'Support' }],
          firstSeenAt: '2026-09-25T08:15:00.000Z', lastSeenAt: now }],
      } })
    }
    // A team with no lists, on a server that offers a file and nothing else to
    // import from: what every suite sees unless it mocks these itself.
    if (pathname === '/api/v1/comms/contact-lists' && method === 'GET') return json(route, { lists: [] })
    // The Accounts and Channels pages list installed forms from both systems.
    // This team has not installed either form type on a website.
    if (pathname === '/api/v1/comms/contact-forms' && method === 'GET') return json(route, { forms: [] })
    if (pathname === '/api/v1/comms/newsletter/forms' && method === 'GET') return json(route, { forms: [] })
    if (pathname === '/api/v1/comms/import-sources' && method === 'GET') return json(route, {
      mailchimp: { available: false }, linkedin: { available: false },
      hubspot: { state: 'not_connected', account: null }, text: { available: false },
    })
    if (pathname === '/api/v1/comms/contact-suggestions') {
      return json(route, { rows: [], page: 1, pageCount: 1, total: 0 })
    }
    if (pathname === '/api/v1/comms/contact-assignments' && method === 'GET') {
      return json(route, { identities: [] })
    }
    // The sales queues have two Inbox stages and no waiting Outbox messages.
    if (pathname === '/api/v1/comms/outbox/summary' && method === 'GET') return json(route, {
      counts: { scheduled: 0, sent: 0, skipped: 0, to_review: 0, with_agent: 0 }, requests: [],
      lifecycleReady: true, lifecycle: [],
      inboxLifecycle: [
        { key: 'lead', label: 'Lead', mark: 'prospect', color: '#2563eb', instruction: 'Evaluate interest.', count: 1 },
        { key: 'customer', label: 'Customer', mark: 'client', color: '#15803d',
          instruction: 'Has an active customer relationship.', count: 1 },
      ],
    })
    if (pathname === '/api/v1/comms/outbox/items' && method === 'GET') return json(route, { items: [], truncated: false })
    if (pathname === '/api/v1/comms/outreach/batches' && method === 'GET') return json(route, {
      meta: { hasMore: false, nextCursor: null, prevCursor: null }, rows: [],
    })
    throw new Error(`Unhandled Comms fixture: ${method} ${pathname}`)
  }
  const setEnrolledHealth = (code) => {
    enrolled = { ...enrolled, syncHealthCode: code,
      health: code === 'healthy' ? 'healthy' : 'needs_attention' }
  }
  const setEndpointHealth = (code) => {
    endpoint = { ...endpoint, syncHealthCode: code,
      health: code === 'healthy' ? 'healthy' : 'needs_attention' }
  }
  const setMailboxesAvailable = (available) => { mailboxesAvailable = available }
  /** `null` accepts the next CRM save; `{ status, code, message }` refuses it. */
  const setCrmSaveRefusal = (refusal) => { crmSaveRefusal = refusal }
  return {
    calls, files, ids, messageBody: (id) => messages.find((item) => item.id === id)?.body ?? null,
    meta, respond, savedDrafts, setCrmSaveRefusal, setEndpointHealth, setEnrolledHealth,
    setMailboxesAvailable, shell,
    setEmailAgentManagement: (enabled) => { endpoint.canManageAgents = enabled },
    setConversationAutomation: (automation) => { conversation = { ...conversation, automation } },
  }
}
