// Deterministic boundary fixtures for the connected-mail browser suite. They
// are HTTP responses, not a component fixture: the production router, shell,
// React Query facade and email components all run unchanged in Chromium.

export const startMailReaderSession = language => {
  localStorage.setItem('nessie.admin.token', 'connected-mail-e2e-token')
  localStorage.setItem('nessie.product-counts.v1', JSON.stringify({ version: 1, enabled: false, day: '' }))
  if (language) localStorage.setItem('nessie.language', language)
  class QuietWebSocket extends EventTarget { static OPEN = 1; readyState = 1; send() {} close() {} }
  window.WebSocket = QuietWebSocket
}

const now = '2026-09-04T09:30:00.000Z'
const gmailDraftId = '99999999-9999-4999-8999-999999999999'
const gmailApprovalId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const mailboxComposeCardId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const ids = {
  channel: '11111111-1111-4111-8111-111111111111',
  organization: '22222222-2222-4222-8222-222222222222',
  project: '33333333-3333-4333-8333-333333333333',
  team: '44444444-4444-4444-8444-444444444444',
  thread: '55555555-5555-4555-8555-555555555555',
  user: '66666666-6666-4666-8666-666666666666',
}

const envelope = (data) => ({ data })

export const createMailFixtures = ({
  superAdmin = false, accountIds: { gmail = 'gmail-1', operations = 'mailbox-1', finance = 'mailbox-2' } = {},
} = {}) => {
  const calls = []
  const unhandled = []
  let uploadSequence = 0
  let doorwayAllowed = true
  let doorwayVisible = false
  let gmailApprovalCardVisible = false
  let clientsApproval = false
  let gmailDraftState = 'draft'
  let gmailSendAfter = null
  let gmailDraftAttachments = []
  let loseNextGmailSendResponse = false
  let gmailCapabilities = { canCompose: true, canRead: true, canSend: true }
  let gmailApprovalVisible = false
  let releaseGmailApprovalPreview
  let mailboxComposeCardVisible = false
  let mailboxComposeCardResolution = null
  let threadsFail = false
  let readFails = false

  const accounts = () => [
    {
      address: 'alex@example.com', ...gmailCapabilities,
      id: gmail, label: 'Alex work', scope: 'personal',
      source: 'gmail', status: 'active',
    },
    {
      address: 'inbox@team.example', canCompose: true, canRead: true,
      canSend: true, id: operations, label: 'Operations inbox', scope: 'shared',
      source: 'mailbox', status: 'active',
    },
    {
      address: 'finance@team.example', canCompose: true, canRead: true,
      canSend: true, id: finance, label: 'Finance inbox', scope: 'shared',
      source: 'mailbox', status: 'active',
    },
  ].filter((account) => doorwayAllowed || account.id !== gmail)

  const conversation = {
    earlierMessagesMayExist: false,
    id: 'thread-1',
    messages: [
      {
        attachments: [], blockedRemoteContent: true,
        body: '<p>Hello from <strong>Acme</strong>.</p><p>  </p><p>&nbsp;</p><p>Next paragraph.</p><img alt="remote logo" data-blocked-src="https://tracker.example/pixel.png">',
        bodyFormat: 'html', cc: [], from: 'Casey <casey@acme.example>',
        id: 'message-1', inReplyTo: null, messageId: null, receivedAt: now, subject: 'Launch checklist',
        threadId: 'thread-1', to: ['alex@example.com'],
      },
    ],
  }

  const conversationTwo = {
    ...conversation,
    id: 'thread-2',
    messages: [{
      ...conversation.messages[0], bodyFormat: 'text',
      body: 'Budget confirmed.\r\n  \r\n\t\r\n\r\n' + Array.from({ length: 25 }, (_, i) => `Budget detail ${i + 1}`).join('\n'),
      from: 'Morgan <morgan@example.com>',
      id: 'message-2', subject: 'Budget', threadId: 'thread-2',
    }],
  }

  const threads = {
    estimate: 2,
    items: [
      {
        from: 'Casey <casey@acme.example>', hasAttachments: false, id: 'thread-1',
        messageCount: 1, receivedAt: now, snippet: 'Hello from Acme.',
        subject: 'Launch checklist', unread: true,
      },
      {
        from: 'Morgan <morgan@example.com>', hasAttachments: true, id: 'thread-2',
        messageCount: 2, receivedAt: '2026-09-03T09:30:00.000Z', snippet: 'Budget confirmed.',
        subject: 'Budget', unread: false,
      },
    ],
    nextCursor: 'next-page',
  }

  const me = {
    auth: { autoRedirectToSso: false, providerId: 'local', providerType: 'local' },
    context: {
      bootstrapMode: false, channelId: null, organizationId: ids.organization,
      projectId: ids.project, teamId: ids.team,
    },
    session: { issuedAt: now, sessionId: '77777777-7777-4777-8777-777777777777' },
    user: { superAdmin, displayName: 'Alex Example', email: 'alex@example.com', id: ids.user, roleIds: ['owner'] },
  }

  const channel = {
    createdAt: now, defaultThreadId: ids.thread, id: ids.channel, label: 'Email triage',
    lastMessageAt: now, memberRole: 'owner', organizationId: ids.organization,
    projectId: ids.project, projectName: 'Launch', scope: 'project', slug: 'email-triage',
    teamId: ids.team, teamName: 'Delivery', type: 'standard', unreadCount: 0,
    updatedAt: now, viewerCanManage: true,
    // Required beside `viewerCanManage`, and a different authority: placing
    // an agent is owner-or-admin standing, adding a person is any member. A
    // stubbed record without it fails `ChannelRecordSchema.parse` in the
    // client — and `viewerIsMember` is required for the same reason, with the
    // composer riding on it.
    viewerCanManageAgents: false, viewerIsMember: true, visibility: 'private',
  }

  const threadDoorway = { accountId: gmail, mode: 'thread', source: 'gmail', threadId: 'thread-1' }
  let doorway = threadDoorway
  const doorwayMessage = {
    content: 'I found an email that needs your review.', createdAt: now,
    id: '88888888-8888-4888-8888-888888888888', role: 'assistant', threadId: ids.thread,
  }
  const mailboxComposeCard = {
    action: 'respond',
    actions: [
      { key: 'send', label: 'Send', style: 'primary', submits: true },
      {
        collectsValues: true,
        href: `/mail/mailbox/${operations}/compose`,
        key: 'edit', label: 'Edit', style: 'secondary', submits: false,
      },
      { key: 'cancel', label: 'Cancel', style: 'secondary', submits: false },
    ],
    agentId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
    agentName: 'Mail assistant',
    blocks: [
      { default: 'casey@acme.example', input: 'text', key: 'to', label: 'To', required: true, type: 'input' },
      { default: 'team@acme.example', input: 'text', key: 'cc', label: 'Cc', type: 'input' },
      { default: 'audit@acme.example', input: 'text', key: 'bcc', label: 'Bcc', type: 'input' },
      { default: 'Launch plan', input: 'text', key: 'subject', label: 'Subject', required: true, type: 'input' },
      { default: 'Please review the attached launch plan.', input: 'textarea', key: 'body', label: 'Message', required: true, type: 'input' },
    ],
    cardId: mailboxComposeCardId,
    expiresAt: null,
    messageId: doorwayMessage.id,
    resolution: null,
    service: { key: 'mail', label: 'Email', domain: 'nessie.local' },
    status: 'open',
    threadId: ids.thread,
    title: 'Compose email',
    waitingFor: [],
  }

  const shellResponse = (pathname) => {
    if (pathname === '/api/v1/identity/themes') return { themes: [], organizationDefault: null, teamDefault: null,
      effectiveDefault: 'nessie', canManageOrganization: false, canManageTeam: false }
    if (pathname === '/api/v1/agents' || pathname === '/api/v1/agents/all') return []
    if (pathname === '/api/v1/messaging/channels') return [channel]
    if (pathname === '/api/v1/tasks/projects' || pathname === '/api/v1/identity/teams' || pathname === '/api/v1/identity/users' || pathname === '/api/v1/messaging/favorites') return []
    if (pathname === '/api/v1/integrations/products') return []
    if (pathname === '/api/v1/messaging/alerts/summary') return { assignedWork: { projects: {}, total: 0 }, knowledge: { projects: {}, total: 0 }, unreadCount: 0 }
    if (pathname === '/api/v1/messaging/threads/activity') return { hasMore: false, items: [], unreadTotal: 0 }
    if (pathname === '/api/v1/workflows/workflow-runs') return []
    // The shell reads the person's scoped settings (time zone) on every page; none are saved.
    if (pathname === '/api/v1/workflows/settings/scoped') return { settings: [] }
    if (pathname === '/api/v1/messaging/direct-messages/unread') return { items: [] }
    if (pathname === '/api/v1/messaging/personal-assistant') return null
    if (pathname === '/api/v1/messaging/alerts') return []
    if (pathname === '/api/v1/messaging/events/stream') return null
    // The shell reads the announcement banner and the News feed on every page,
    // as the mailbox-onboarding fixture answers them; News is an object.
    if (pathname === '/api/v1/billing-platform/announcements/banner') return null
    if (pathname === '/api/v1/billing-platform/news') return { articles: [], notificationsMuted: false, unreadCount: 0 }
    // The Admin sidebar reads billing capability as it mounts, so any walk
    // through /admin races it; answer with no billing authority at all.
    if (pathname === '/api/v1/billing-platform/billing/capability') return {
      canManageBilling: false, canReadTeamUsage: false, canReadStatement: false,
      scope: { organisationId: ids.organization, teamId: ids.team, tokenVersion: 0, userId: ids.user },
    }
    return undefined
  }

  const clientsEndpointId = '22222222-2222-4222-8222-222222222222'
  const clientsConversationId = '11111111-1111-4111-8111-111111111111'
  const gmailApproval = {
    action: 'tool.invoke', agentId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', channelId: ids.channel,
    createdAt: now, expiresAt: '2036-09-04T10:30:00.000Z', id: gmailApprovalId,
    reason: 'Review this exact Gmail message before it is sent.', requesterId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
    context: null, resolution: null, resolutionNote: null, resolverId: null, status: 'pending', toolName: 'gmail_draft_send',
  }
  const gmailApprovalPreview = {
    approvalId: gmailApprovalId, bcc: ['audit@example.com'], cc: ['team@example.com'],
    expiresAt: gmailApproval.expiresAt, externalDisclosureSources: [], mailboxAddress: 'alex@example.com',
    status: 'pending', subject: 'Exact Gmail approval subject', text: 'Exact private Gmail body.', to: ['recipient@example.com'],
  }

  const respond = async (route, request) => {
    const url = new URL(request.url())
    const method = request.method()
    const { pathname } = url
    calls.push({ method, pathname, postData: request.postData(), search: url.search })
    const json = (data, status = 200) => route.fulfill({
      contentType: 'application/json', body: JSON.stringify(envelope(data)), status,
    })
    if (pathname === '/api/v1/knowledge/uploads' && method === 'POST') {
      uploadSequence += 1
      return json({ id: `aaaaaaaa-aaaa-4aaa-8aaa-${String(uploadSequence).padStart(12, '0')}`,
        organizationId: ids.organization, uploaderId: ids.user, filename: 'fixture-file', mime: 'application/pdf',
        sizeBytes: '4', kind: 'file', hasThumbnail: false, createdAt: now })
    }
    if (pathname.startsWith('/api/attachments/') && method === 'DELETE') return json(null)

    if (pathname === '/api/auth/me') return json(me)
    if (pathname === '/api/auth/providers') return json([])
    if (pathname === '/api/site-agent/pilot' && method === 'GET') return json({ enabled: false, canTeach: false })
    // A company signature the composer draws under the body: on for the team mailbox, off for the rest.
    if (pathname === '/api/v1/comms/email-signature' && method === 'GET') return json({
      template: { bodyMarkdown: '**{FULL_NAME}**\n{POSITION}\n{EMAIL}', design: null, applyToAll: false, updatedAt: null },
      coverage: { addresses: 3, signing: 1 },
      fields: [{ id: 'position', key: 'POSITION', label: 'Position', position: 0 }], canManage: false,
    })
    if (method === 'GET' && [`comms%3A${gmail}`, `mailbox%3A${operations}`, `mailbox%3A${finance}`]
      .some((account) => pathname === `/api/v1/identity/accounts/${account}/signature`)) return json({
      enabled: pathname.includes(`mailbox%3A${operations}`), agentIdentity: 'agent', contactUserId: null,
      agentSubtitle: null,
    })
    if (pathname === `/api/v1/comms/email-signature/values/${ids.user}` && method === 'GET') return json({
      userId: ids.user, values: { POSITION: 'Operations lead' },
    })
    if (pathname === '/api/v1/identity/team/avatar' && method === 'GET') return route.fulfill({
      status: 404, contentType: 'application/json',
      body: JSON.stringify({ error: { code: 'AVATAR_NOT_FOUND', message: 'This team has no avatar' } }),
    })
    if (pathname === '/api/v1/identity/organizations/current') return json(null)
    // The Clients menu's Outbox counts and the avatars' retired-agent list: nothing in either here.
    if (pathname === '/api/v1/comms/outbox/summary' && method === 'GET') return json({
      counts: { scheduled: 0, sent: 0, skipped: 0, to_review: 0, with_agent: 0 }, requests: [],
    })
    if (pathname === '/api/v1/agents/retired-identities' && method === 'GET') return json([])
    if (pathname === '/api/v1/identity/presence') return json([])
    if (pathname === '/api/v1/tasks/assignees') return json([])
    if (pathname === '/api/v1/identity/presence/heartbeat' || pathname === '/api/v1/identity/push-surfaces/heartbeat') return json({})
    if (pathname === '/api/auth/me/preferences' && method === 'PATCH') return json(me)
    if (pathname === '/api/v1/workflows/approvals/pending/count') return json({ count: gmailApprovalVisible ? 1 : 0 })
    if (pathname === '/api/v1/workflows/approvals') return route.fulfill({
      body: JSON.stringify({
        data: gmailApprovalVisible ? [gmailApproval] : [],
        meta: { hasMore: false, nextCursor: null, prevCursor: null, total: gmailApprovalVisible ? 1 : 0 },
      }),
      contentType: 'application/json', status: 200,
    })
    if (pathname === `/api/v1/workflows/approvals/${gmailApprovalId}/resolve` && method === 'POST') {
      gmailApproval.status = request.postDataJSON().resolution
      return json(gmailApproval)
    }
    if (pathname === `/api/v1/workflows/approvals/${gmailApprovalId}`) return json(gmailApproval)
    if (pathname === `/api/v1/comms/approvals/${gmailApprovalId}/draft`) return json(gmailApprovalPreview)
    if (pathname === `/api/v1/comms/gmail/drafts/approvals/${gmailApprovalId}/draft`) {
      await new Promise((resolve) => { releaseGmailApprovalPreview = resolve })
      return json(gmailApprovalPreview)
    }
    if (pathname.startsWith('/api/v1/identity/users/') && pathname.endsWith('/avatar')) return route.fulfill({ status: 204 })
    if (pathname === '/api/v1/messaging/voice/capability') return json({ available: false })
    if (pathname === '/api/auth/accounts') return json({ accounts: [] })
    if (pathname === '/api/v1/comms/connections') return json({ connections: [] })
    if (pathname === '/api/v1/comms/sms/numbers' && method === 'GET') return json([])
    if (pathname === '/api/v1/comms/calendars' && method === 'GET') return json({ accounts: [], calendars: [] })
    if (pathname === `/api/v1/identity/channels/${ids.channel}/supervision` && method === 'GET') {
      return json({ readableBySupervisors: false, guidanceForYou: false })
    }
    if (pathname === `/api/v1/agents/threads/${ids.thread}/waiting-card` && method === 'GET') return json({ card: null })
    // /mail sits in Clients, so its menu reads the open counts, the accounts
    // and the entitled teams beside every mail screen.
    if (pathname === '/api/v1/comms/contact-lists') return json({ lists: [] })
    if (pathname === '/api/v1/comms/contacts/counts') return json({ all: 0, unlinked: 0, suggestions: 0 })
    if (pathname === '/api/v1/comms/overview/lifecycle') return json({ state: 'not_configured' })
    if (pathname === '/api/v1/comms/conversations/counts') return json({ all: 0, mine: 0, assigned: 0, unassigned: 0 })
    if (pathname === '/api/v1/comms/endpoints') return json({ endpoints: clientsApproval ? [{
      id: clientsEndpointId, teamId: ids.team, label: 'Support', address: 'support@example.test', provider: 'email',
      mailboxConnectionId: null, status: 'active', canRead: true, canReply: true, canSync: false, canManage: false,
      historyComplete: true, historyTruncated: false, activatedAt: now, health: 'healthy', syncHealthCode: 'healthy',
      lastSyncAttemptAt: now, lastSyncedAt: now,
    }] : [], availableMailboxes: [] })
    if (pathname === '/api/v1/comms/crm-authorities') return json({ catalogEntryId: 'deepcrm', teams: [], authorities: [] })
    if (pathname.startsWith('/api/v1/messaging/channels/') && pathname.endsWith('/call')) return json(null)
    // A room opened by its address is read on its own until the channel list
    // answers. The reader is a member of the one room here, so the directory
    // entry is the full record; any other id stays unhandled and fails the run.
    if (pathname === `/api/v1/messaging/channels/${ids.channel}` && method === 'GET') return json({
      access: 'full', channel, viewerIsMember: true,
    })
    if (pathname.startsWith('/api/v1/knowledge/messages/') && pathname.endsWith('/attachments')) return json([])
    if (pathname === '/api/v1/messaging/events/stream') return route.fulfill({
      body: '', contentType: 'text/event-stream', headers: { 'cache-control': 'no-cache' }, status: 200,
    })
    if (pathname === '/api/v1/comms/mail/accounts') return json(accounts())
    // A provider that does not answer: the list cannot load, whatever the account says.
    if (threadsFail && pathname.endsWith('/threads') && pathname.startsWith('/api/v1/comms/mail/accounts/')) return route.fulfill({
      body: JSON.stringify({ error: { code: 'PROVIDER_FAILED', message: 'Provider failed' } }),
      contentType: 'application/json', status: 502,
    })
    if (pathname.endsWith('/threads') && pathname.startsWith('/api/v1/comms/mail/accounts/')) return json(threads)
    // Connect a mailbox reads which sign-ins this deployment can complete.
    if (pathname === '/api/v1/comms/providers') return json({ providers: [
      { available: true, provider: 'google' }, { available: false, provider: 'microsoft' },
    ] })
    if (!doorwayAllowed && pathname.startsWith(`/api/v1/comms/mail/accounts/gmail/${gmail}/`)) return route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ error: { code: 'NOT_FOUND', message: 'Unavailable' } }) })
    if (pathname.startsWith('/api/v1/comms/mail/accounts/') && pathname.endsWith('/read') && method === 'POST') {
      if (readFails) return route.fulfill({ status: 500, contentType: 'application/json',
        body: JSON.stringify({ error: { code: 'READ_FAILED', message: 'Controlled read-state failure' } }) })
      const body = request.postDataJSON()
      if (!Array.isArray(body?.messageIds) || !body.messageIds.length) throw new Error('Human open must name displayed mail')
      for (const row of threads.items) if (row.id === pathname.split('/').at(-2)) row.unread = false
      return json({ markedRead: true })
    }
    if (pathname.endsWith('/threads/thread-1') && pathname.startsWith('/api/v1/comms/mail/accounts/')) return json(conversation)
    if (pathname.endsWith('/threads/thread-2') && pathname.startsWith('/api/v1/comms/mail/accounts/')) return json(conversationTwo)
    if (pathname === `/api/v1/comms/gmail/drafts/${gmailDraftId}/status` && method === 'GET') return json({
      id: gmailDraftId, sendAfter: gmailSendAfter, state: gmailDraftState,
    })
    if (pathname === `/api/v1/agents/agent-cards/${mailboxComposeCardId}` && method === 'GET') return json({
      ...mailboxComposeCard,
      action: mailboxComposeCardResolution ? 'none' : 'respond',
      resolution: mailboxComposeCardResolution,
      status: mailboxComposeCardResolution?.actionKey === 'cancel' ? 'cancelled' : mailboxComposeCardResolution ? 'resolved' : 'open',
    })
    if (pathname === `/api/v1/agents/agent-cards/${mailboxComposeCardId}/respond` && method === 'POST') {
      const body = JSON.parse(request.postData() ?? '{}')
      mailboxComposeCardResolution = {
        actionKey: body.actionKey,
        actionLabel: body.actionKey === 'edit' ? 'Edit' : 'Send',
        at: now,
        byName: 'Alex Example',
        byUserId: ids.user,
        secrets: {},
        values: body.actionKey === 'send' ? { ...body.values,
          cc: String(body.values?.cc ?? '').split(',').map(value => value.trim()).filter(Boolean),
          bcc: String(body.values?.bcc ?? '').split(',').map(value => value.trim()).filter(Boolean),
        } : body.values ?? {},
      }
      if (body.actionKey === 'cancel') return json({ cardId: mailboxComposeCardId, status: 'dismissed' })
      if (body.actionKey === 'send') return json({ cardId: mailboxComposeCardId, status: 'sent' })
      return json({ cardId: mailboxComposeCardId, responseMessageId: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', status: 'resolved' })
    }
    if (pathname === `/api/v1/comms/gmail/drafts/${gmailDraftId}` && method === 'GET') return json({
      attachments: gmailDraftAttachments, bcc: [], body: 'Thanks — I will take this from here.', cc: [],
      connectionId: gmail, contentFingerprint: 'fingerprint-1', editable: gmailDraftState === 'draft', id: gmailDraftId, revision: 1, state: gmailDraftState,
      sendAfter: gmailSendAfter,
      subject: 'Re: Launch checklist', to: ['casey@acme.example'],
    })
    if (pathname === `/api/v1/comms/gmail/drafts/${gmailDraftId}/send` && method === 'POST') {
      gmailDraftState = 'sending'
      gmailSendAfter = new Date(Date.now() + 15_000).toISOString()
      return json({ sendAfter: gmailSendAfter, status: 'sending' })
    }
    if (pathname.startsWith('/api/v1/comms/gmail/drafts/') && pathname.endsWith('/undo') && method === 'POST') {
      gmailDraftState = 'draft'
      gmailSendAfter = null
      return json({ state: 'draft' })
    }
    if (pathname.endsWith('/drafts') && pathname.startsWith('/api/v1/comms/mail/accounts/') && method === 'POST') return json({
      contentFingerprint: 'fingerprint-1', id: gmailDraftId, status: 'draft',
    })
    if (pathname.includes('/drafts/') && pathname.startsWith('/api/v1/comms/mail/accounts/') && method === 'PATCH') return json({
      contentFingerprint: 'fingerprint-2', id: pathname.split('/').at(-1), status: 'draft',
    })
    if (pathname.endsWith('/send') && pathname.startsWith('/api/v1/comms/mail/accounts/') && method === 'POST') {
      const gmail = pathname.includes('/gmail/')
      if (gmail) {
        gmailDraftState = 'sending'
        gmailSendAfter = new Date(Date.now() + 15_000).toISOString()
        if (loseNextGmailSendResponse) {
          loseNextGmailSendResponse = false
          return route.fulfill({
            body: JSON.stringify({ error: { code: 'RESPONSE_LOST', message: 'response lost' } }),
            contentType: 'application/json', status: 504,
          })
        }
      }
      return json({
        id: gmail ? gmailDraftId : 'mailbox-sent',
        sendAfter: gmail ? gmailSendAfter : undefined,
        status: gmail ? 'sending' : 'sent',
      })
    }
    if (pathname === `/api/v1/messaging/threads/${ids.thread}/messages`) {
      // An approval lives on its card in the conversation, so the mail-send
      // preview is reached the way a person reaches it: by opening the room.
      if (gmailApprovalCardVisible) {
        return json([{
          ...doorwayMessage,
          metadata: {
            approvalGate: {
              action: 'tool.invoke',
              approvalId: gmailApprovalId,
              status: 'pending',
              toolName: clientsApproval ? 'clients_reply' : 'gmail_draft_send',
            },
          },
        }])
      }
      return json(doorwayVisible
        ? [{ ...doorwayMessage, metadata: mailboxComposeCardVisible
          ? { agentCard: { cardId: mailboxComposeCardId, schemaVersion: 1 } }
          : { mailSurfaceDoorway: doorway } }]
        : [])
    }
    if (pathname === `/api/v1/messaging/threads/${ids.thread}/thinking`) return json({ runs: [] })
    if (pathname === `/api/v1/messaging/threads/${ids.thread}/document-streams`) return json([])
    // The room header reads the conversation's pending check-backs to decide
    // whether to show their doorway. Nothing is scheduled in this suite.
    if (pathname === `/api/v1/messaging/threads/${ids.thread}/reminders` && method === 'GET') return json({
      nextCursor: null, reminders: [],
    })
    if (pathname === `/api/v1/messaging/threads/${ids.thread}/stream`) return route.fulfill({
      body: '', contentType: 'text/event-stream', headers: { 'cache-control': 'no-cache' }, status: 200,
    })
    if (pathname === `/api/v1/messaging/threads/${ids.thread}/read` && method === 'POST') return json({})

    const shell = shellResponse(pathname)
    if (shell !== undefined) return json(shell)
    unhandled.push({ method, pathname, search: url.search })
    // Returning a successful empty boundary keeps React Query from emitting a
    // second, less useful console error; the runner fails with this exact list.
    return json({})
  }

  return {
    channel,
    calls,
    ids: { ...ids, gmailDraft: gmailDraftId, mailboxComposeCard: mailboxComposeCardId },
    unhandled,
    respond,
    showDoorway: () => {
      doorway = threadDoorway
      doorwayVisible = true
      gmailApprovalCardVisible = false
      mailboxComposeCardVisible = false
    },
    showComposeDoorway: () => {
      gmailDraftState = 'draft'
      gmailSendAfter = null
      gmailApprovalCardVisible = false
      mailboxComposeCardVisible = false
      doorway = { accountId: gmail, draftId: gmailDraftId, mode: 'compose', source: 'gmail' }
    },
    showMailboxComposeCard: ({ cc = 'team@acme.example', bcc = 'audit@acme.example' } = {}) => {
      for (const block of mailboxComposeCard.blocks) {
        if (block.type === 'input' && block.key === 'cc') block.default = cc
        if (block.type === 'input' && block.key === 'bcc') block.default = bcc
      }
      mailboxComposeCardResolution = null
      mailboxComposeCardVisible = true
      doorwayVisible = true
      gmailApprovalCardVisible = false
    },
    showAccountDoorway: () => {
      doorway = { accountId: gmail, mode: 'account', source: 'gmail' }
      doorwayVisible = true
      mailboxComposeCardVisible = false
      gmailApprovalCardVisible = false
    },
    showSelectedAccountDoorway: () => {
      doorway = { accountId: gmail, mode: 'account', source: 'gmail', threadIds: ['thread-1', 'thread-2'] }
      doorwayVisible = true
      mailboxComposeCardVisible = false
      gmailApprovalCardVisible = false
    },
    denyDoorway: () => { doorwayAllowed = false },
    loseNextGmailSendResponse: () => { loseNextGmailSendResponse = true },
    showClientsApproval: () => {
      clientsApproval = true
      gmailApprovalCardVisible = true
      gmailApprovalVisible = true
      gmailApproval.status = 'pending'
      gmailApproval.toolName = 'clients_reply'
      gmailApproval.context = { commsEndpointId: clientsEndpointId, commsConversationId: clientsConversationId }
      doorwayVisible = true
    },
    showPendingGmailApproval: () => {
      gmailApprovalVisible = true
      gmailApprovalCardVisible = true
      doorwayVisible = true
    },
    releasePendingGmailApprovalPreview: () => { releaseGmailApprovalPreview?.() },
    setGmailDraftActionStatus: (next) => {
      gmailDraftState = next.state
      if (Object.hasOwn(next, 'sendAfter')) gmailSendAfter = next.sendAfter
    },
    allowDoorway: () => { doorwayAllowed = true },
    failThreads: (next) => { threadsFail = next },
    failRead: (next) => { readFails = next },
    setGmailCapabilities: (next) => { gmailCapabilities = { ...gmailCapabilities, ...next } },
    setGmailDraftAttachments: (next) => { gmailDraftAttachments = next },
  }
}
