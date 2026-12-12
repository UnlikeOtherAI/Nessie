/**
 * A scripted API for Admin › Email addresses.
 *
 * The connect ladder's own fixture answers the shell, discovery and the
 * connect itself (`../mailbox-onboarding/fixtures.mjs`); this one answers what
 * the guided flow adds on top — the selected team, its mailbox accounts, the
 * new address's agents and the Clients enrolment — and records every write so
 * the suite can check what the flow posted, not only what it showed.
 */

import { createOnboardingFixtures } from '../mailbox-onboarding/fixtures.mjs'

const envelope = (data) => ({ data })
const now = '2026-10-11T09:00:00.000Z'

export const createEmailAddressFixtures = ({ admin = true, native = false, google = false } = {}) => {
  const base = createOnboardingFixtures({ google })
  const ids = {
    ...base.ids,
    agentA: '88888888-8888-4888-8888-888888888881',
    agentB: '88888888-8888-4888-8888-888888888882',
    endpoint: '66666666-6666-4666-8666-666666666666',
    // The id the onboarding fixture gives every connected mailbox.
    mailbox: '55555555-5555-4555-8555-555555555555',
  }
  const accountId = `mailbox:${ids.mailbox}`
  const accountReads = []
  const grantWrites = []
  const enrolments = []
  const allowed = new Map([[ids.agentA, false], [ids.agentB, false]])

  const mailboxAccount = () => ({
    actions: ['open_mail', 'test', 'disconnect'],
    agents: { canManage: true, count: [...allowed.values()].filter(Boolean).length, rule: 'listed' },
    capabilities: ['Read and send email'],
    connectedAt: now,
    detail: 'support@example.com',
    id: accountId,
    integration: null,
    kind: 'mailbox',
    label: 'support@example.com',
    lastActiveAt: null,
    owner: { kind: 'team', name: 'Support', teamId: ids.team },
    purpose: 'mail',
    scope: 'team',
    service: 'imap',
    serviceName: 'Other email provider',
    status: { remedy: 'none', sentence: 'Connected and working.', word: 'connected' },
  })

  const nativeAccounts = () => ['google', 'microsoft'].map((service, index) => ({
    ...mailboxAccount(), kind: 'comms', service, serviceName: service === 'google' ? 'Gmail' : 'Outlook',
    id: `comms:77777777-7777-4777-8777-77777777777${index}`, scope: 'person',
    detail: index === 0 ? 'personal@gmail.example' : 'work@outlook.example',
    label: index === 0 ? 'My Gmail' : 'My Outlook',
    owner: { kind: 'person', userId: ids.user, displayName: 'Alex Example', isViewer: true },
  }))

  const connection = () => ({
    address: 'support@example.com',
    agentIds: [...allowed].filter(([, on]) => on).map(([agentId]) => agentId),
    createdByUserId: ids.user,
    id: ids.mailbox,
    imapHost: 'imap.example.com',
    imapPort: 993,
    imapSecurity: 'tls',
    label: 'support@example.com',
    lastVerifiedAt: now,
    ownerUserId: null,
    scope: 'team',
    smtpHost: 'smtp.example.com',
    smtpPort: 587,
    smtpSecurity: 'starttls',
    status: 'active',
    statusReason: null,
    teamId: ids.team,
    username: 'support@example.com',
  })

  const grants = () => ({
    agents: [
      {
        agentId: ids.agentA, allowed: allowed.get(ids.agentA), name: 'Support Bot',
        role: 'Answers customer email', tools: 'on', visibility: 'team',
      },
      {
        agentId: ids.agentB, allowed: allowed.get(ids.agentB), name: 'Sales Bot',
        role: null, tools: 'off', visibility: 'team',
      },
    ],
    canManage: true,
    manageReason: null,
    rule: 'listed',
    subjectId: accountId,
    toolsLabel: 'Mailbox tools',
  })

  const member = {
    auth: { autoRedirectToSso: false, providerId: 'local', providerType: 'local' },
    context: {
      bootstrapMode: false,
      channelId: null,
      organizationId: ids.organization,
      projectId: ids.project,
      teamId: ids.team,
    },
    session: { issuedAt: now, sessionId: '77777777-7777-4777-8777-777777777777' },
    user: { displayName: 'Morgan Member', email: 'morgan@example.com', id: ids.user, roleIds: ['member'] },
  }

  const team = {
    callProvider: 'jitsi',
    callProviderAvailability: { google_meet: false, jitsi: true, microsoft_teams: false },
    createdAt: now,
    externallyManaged: false,
    id: ids.team,
    memberCount: 1,
    name: 'Support',
    projectId: ids.project,
    viewerIsMember: true,
  }

  const respond = async (route, request) => {
    const url = new URL(request.url())
    const method = request.method()
    // An account id travels encoded (`mailbox%3A…`); match it as the API reads it.
    const pathname = decodeURIComponent(url.pathname)
    const json = (data, status = 200) => route.fulfill({
      body: JSON.stringify(envelope(data)),
      contentType: 'application/json',
      status,
    })

    // A member signs in to the same team; only the role differs.
    if (pathname === '/api/auth/me' && !admin) return json(member)
    if (pathname === '/api/v1/identity/teams') return json([team])
    if (pathname === '/api/v1/comms/endpoints' && method === 'GET') {
      return json({ endpoints: [], availableMailboxes: [] })
    }
    // Once connected, the address is the team's mailbox connection; its page reads its controls from it.
    if (pathname === '/api/v1/comms/mailbox-connections' && method === 'GET') {
      return json({ connections: base.connectAttempts.length > 0 ? [connection()] : [] })
    }
    if (pathname === '/api/v1/identity/accounts' && method === 'GET') {
      const scope = url.searchParams.get('scope')
      accountReads.push(scope)
      const connected = base.connectAttempts.length > 0
      if (scope === 'me' && native) return json({ accounts: nativeAccounts() })
      if (!admin && scope !== 'me') return route.fulfill({ status: 403 })
      return json({ accounts: scope === `team:${ids.team}` && connected ? [mailboxAccount()] : [] })
    }
    const nativeAccount = native ? nativeAccounts().find((account) => pathname.startsWith(`/api/v1/identity/accounts/${account.id}`)) : null
    if (nativeAccount) {
      if (pathname.endsWith('/mail-automation')) return json({ canManage: true,
        defaultAction: 'none', folderActions: {}, agents: [],
        folders: [{ id: 'INBOX', name: 'Inbox', excluded: false }, { id: 'Junk', name: 'Junk', excluded: true }],
      })
      if (pathname.endsWith('/mail-sync')) return json({ canManage: false,
        defaultPollIntervalMinutes: 10, pollIntervalMinutes: null })
      if (pathname.endsWith('/agents')) return json({ ...grants(), subjectId: nativeAccount.id })
      return json({ account: nativeAccount,
        usedIn: { agents: [], automations: [], browsers: [], hiddenCount: 0, projects: [] } })
    }
    if (pathname === `/api/v1/identity/accounts/${accountId}` && method === 'GET') {
      return json({
        account: mailboxAccount(),
        usedIn: { agents: [], automations: [], browsers: [], hiddenCount: 0, projects: [] },
      })
    }
    if (pathname === `/api/v1/identity/accounts/${accountId}/mail-automation`) return json({
      canManage: admin, defaultAction: 'none', folderActions: {},
      folders: [{ id: 'INBOX', name: 'Inbox', excluded: false }, { id: 'Junk', name: 'Junk', excluded: true }],
      agents: [{ id: ids.agentA, name: 'Support Bot' }],
    })
    if (pathname === `/api/v1/identity/accounts/${accountId}/mail-sync`) return json({ canManage: admin,
      defaultPollIntervalMinutes: 10, pollIntervalMinutes: null })
    if (pathname === `/api/v1/identity/accounts/${accountId}/agents` && method === 'GET') return json(grants())
    const grantPath = pathname.match(/^\/api\/v1\/identity\/accounts\/([^/]+)\/agents\/([^/]+)$/)
    if (grantPath && method === 'PUT') {
      const body = JSON.parse(request.postData() ?? '{}')
      const agentId = grantPath[2]
      grantWrites.push({ accountId: grantPath[1], agentId, allowed: body.allowed })
      allowed.set(agentId, body.allowed)
      return json({ agent: grants().agents.find((agent) => agent.agentId === agentId) ?? null, subjectId: accountId })
    }
    if (pathname === '/api/v1/comms/endpoints' && method === 'POST') {
      enrolments.push(JSON.parse(request.postData() ?? '{}'))
      return json({ id: ids.endpoint }, 201)
    }
    return base.respond(route, request)
  }

  return { ...base, accountReads, enrolments, grantWrites, ids, respond }
}
