import { createMailFixtures } from '../connected-mail/fixtures.mjs'
import { createMetaState } from './meta-fixtures.mjs'
import { respondMeta } from './meta-routes.mjs'

const now = '2026-09-28T10:30:00.000Z'
const ids = {
  conversation: '11111111-1111-4111-8111-111111111111',
  endpoint: '22222222-2222-4222-8222-222222222222',
  mailbox: '33333333-3333-4333-8333-333333333333',
  stream: '44444444-4444-4444-8444-444444444444',
  inbound: '55555555-5555-4555-8555-555555555555',
  older: '66666666-6666-4666-8666-666666666666',
  user: '77777777-7777-4777-8777-777777777777',
  team: '88888888-8888-4888-8888-888888888888',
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
  authorKind, attachments: [], deletedByCustomer: false, deliveryErrorCode: null,
})

/**
 * `meta: true` adds the Facebook and Instagram channels and their
 * conversations; without it the install is email-only, as it was before, and
 * Facebook & Instagram reads as not set up on this server.
 */
export const createCommsFixtures = ({ meta: withMeta = false } = {}) => {
  const shell = createMailFixtures()
  const calls = []
  const meta = createMetaState()
  if (!withMeta) meta.setStatus({ configured: false })
  let mailboxesAvailable = true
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
  let conversation = {
    id: ids.conversation, topic: 'Launch checklist', endpointId: ids.endpoint,
    customerLabel: 'Casey Morgan', state: 'needs_reply', assignedUserId: null,
    assignedUserLabel: null, latestMessageAt: now, oldestNeedsReplyAt: now,
    resolutionOutcome: null, revision: 1, provider: 'email', automation: automationOff,
  }
  let messages = [{
    id: ids.inbound, streamId: ids.stream, kind: 'inbound',
    body: 'Please check https://example.com/' + 'very-long-unbroken-path-'.repeat(12),
    occurredAt: now, authorLabel: 'Casey Morgan', deliveryState: null,
    replyDisposition: 'needs_reply', ...messageFields('customer'),
  }]
  let customerLinks = []
  const customer = {
    key: { provider: 'hubspot', orgId: 'portal-123', teamId: 'portal-123', recordId: 'contact-12' },
    displayName: 'Casey Morgan', companyLabel: 'Acme', lifecycle: 'Customer',
    ownerLabel: 'Maya', sourceVersion: '2', fetchedAt: now,
  }
  const respond = async (route, request) => {
    const url = new URL(request.url())
    const { pathname } = url
    const method = request.method()
    if (pathname === '/api/auth/accounts' && method === 'GET') {
      return json(route, { accounts: [] })
    }
    if (pathname === '/api/mailbox-connections' && method === 'GET') return json(route, {
      connections: [{ id: ids.mailbox, teamId: ids.team }],
    })
    if (!pathname.startsWith('/api/comms/')) return shell.respond(route, request)
    calls.push({ method, pathname, body: request.postData(), search: url.search })
    const metaAnswer = respondMeta({ body: request.postData(), method, pathname, route, state: meta })
    if (metaAnswer) return metaAnswer
    if (pathname === '/api/comms/endpoints' && method === 'GET') return json(route, {
      endpoints: [endpoint, ...(enrolled ? [enrolled] : []), ...(withMeta ? meta.endpoints() : [])],
      availableMailboxes: enrolled || !mailboxesAvailable ? [] : [{
        id: ids.mailbox, label: 'New support', address: 'new@example.com', teamId: ids.team,
      }],
    })
    if (pathname === '/api/comms/endpoints' && method === 'POST') {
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
    if (pathname === '/api/comms/conversations' && method === 'GET') return json(route, {
      conversations: [conversation, {
        ...conversation, id: '99999999-9999-4999-8999-999999999991',
        customerLabel: 'Morgan Ruiz', topic: 'Address update',
        assignedUserLabel: 'Alex Example', assignedUserId: ids.user,
        latestMessageAt: '2026-09-27T15:15:00.000Z',
      }, {
        ...conversation, id: '99999999-9999-4999-8999-999999999992',
        customerLabel: 'Jamie Chen', topic: 'Invoice question', state: 'waiting_on_customer',
        oldestNeedsReplyAt: null, latestMessageAt: '2026-09-25T08:00:00.000Z',
      }, ...(withMeta ? meta.conversations() : [])].sort((left, right) =>
        (right.latestMessageAt ?? '').localeCompare(left.latestMessageAt ?? '')),
    })
    if (pathname === `/api/comms/conversations/${ids.conversation}` && method === 'GET') return json(route, {
      conversation: {
        ...conversation, sendFenceRevision: 1,
        permissions: {
          canRead: true, canNote: true, canClaim: true, canAssign: true,
          canUpdateState: true, canReply: true,
        },
        streams: [{ id: ids.stream, endpointId: ids.endpoint,
          subject: 'Launch checklist', customerAddress: 'casey@acme.example',
          provider: 'email', customerDisplayName: 'Casey Morgan',
          replyWindow: { state: 'none', closesAt: null, extended: false }, replyLimit: null }],
      },
      messages,
      nextMessagesCursor: 'older-page',
    })
    if (pathname === `/api/comms/conversations/${ids.conversation}/messages`) return json(route, {
      messages: [{ id: ids.older, streamId: ids.stream, kind: 'inbound',
        body: 'First contact on Friday.', occurredAt: '2026-09-25T08:15:00.000Z',
        authorLabel: 'Casey Morgan', deliveryState: null, replyDisposition: 'imported',
        ...messageFields('customer') }],
    })
    if (pathname === '/api/comms/assignees') return json(route, {
      assignees: [{ id: ids.user, displayName: 'Alex Example' }],
    })
    if (pathname.endsWith('/claim') && method === 'POST') {
      conversation = { ...conversation, assignedUserId: ids.user,
        assignedUserLabel: 'Alex Example', revision: conversation.revision + 1 }
      return json(route, { revision: conversation.revision })
    }
    if (pathname === `/api/comms/conversations/${ids.conversation}` && method === 'PATCH') {
      const body = JSON.parse(request.postData())
      conversation = { ...conversation, ...('state' in body ? { state: body.state } : {}),
        ...('assignedUserId' in body ? { assignedUserId: body.assignedUserId } : {}),
        revision: conversation.revision + 1 }
      return json(route, { revision: conversation.revision })
    }
    if (pathname.endsWith('/notes') && method === 'POST') {
      messages = [...messages, { id: crypto.randomUUID(), streamId: null, kind: 'note',
        body: JSON.parse(request.postData()).body, occurredAt: now,
        authorLabel: 'Alex Example', deliveryState: null, replyDisposition: null,
        ...messageFields('person') }]
      return json(route, { id: messages.at(-1).id })
    }
    if (pathname.endsWith('/replies') && method === 'POST') {
      const body = JSON.parse(request.postData())
      messages = [...messages, { id: crypto.randomUUID(), streamId: body.streamId, kind: 'outbound',
        body: body.body, occurredAt: now, authorLabel: 'Alex Example',
        deliveryState: 'sent', replyDisposition: null, ...messageFields('person') }]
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
    if (pathname === '/api/comms/crm-authorities') return json(route, {
      catalogEntryId: ids.endpoint, canLink: true,
      teams: [{ id: ids.team, name: 'Support', externalOrgId: 'portal-123',
        externalTeamId: 'portal-123', canConfigure: true }],
      authorities: [{ teamId: ids.team, externalOrgId: 'portal-123',
        externalTeamId: 'portal-123', provider: 'hubspot', providerAccountId: 'portal-123',
        objectType: null, displayNameAttribute: null, emailAttribute: null, myConnection: null }],
    })
    if (pathname === '/api/comms/customers' && method === 'GET') return json(route, {
      records: [customer], scopes: [{ teamId: ids.team, provider: 'hubspot', status: 'ready', nextCursor: null }],
      nextCursor: null,
    })
    if (pathname.startsWith('/api/comms/customers/hubspot/')) return json(route, customer)
    if (pathname === `/api/comms/conversations/${ids.conversation}/customer-links` && method === 'GET') {
      return json(route, { links: customerLinks })
    }
    if (pathname.endsWith('/customer-links') && method === 'POST') {
      customerLinks = [{ id: ids.user, status: 'ready', customer, verification: 'linked' }]
      return json(route, { id: ids.user })
    }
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
  return { calls, ids, meta, respond, setEndpointHealth, setEnrolledHealth, setMailboxesAvailable, shell }
}
