import { createOnboardingFixtures } from '../mailbox-onboarding/fixtures.mjs'

/**
 * One connected private mailbox, its account page, and the two routes an edit
 * uses. The mail servers are the fixture's `refuse` switch: the browser cannot
 * prove a sign-in, so what this suite proves is what the form asks, what it
 * sends and what it shows for the server's verdict.
 */
export const createEditFixture = () => {
  const base = createOnboardingFixtures()
  const id = '55555555-5555-4555-8555-555555555555'
  const now = '2026-10-12T12:00:00.000Z'
  let connection = { id, scope: 'user', ownerUserId: base.ids.user, teamId: null,
    label: 'Jakub work mail', address: 'jakub@example.test', username: 'jakub@example.test',
    imapHost: 'mail.example.test', imapPort: 993, imapSecurity: 'tls', smtpHost: 'mail.example.test',
    smtpPort: 465, smtpSecurity: 'tls', status: 'active', statusReason: null, lastVerifiedAt: now,
    createdByUserId: base.ids.user, agentIds: [] }
  const account = () => ({ id: `mailbox:${id}`, kind: 'mailbox', service: 'imap', serviceName: 'Email',
    purpose: 'mail', label: connection.label, detail: connection.address, scope: 'person',
    owner: { kind: 'person', userId: base.ids.user, displayName: 'Alex Example', isViewer: true },
    status: { word: 'connected', sentence: 'Connected.', remedy: 'none' }, capabilities: ['Read and send mail'],
    agents: { rule: 'listed', count: 0, canManage: true }, actions: ['open_mail', 'test', 'disconnect'],
    integration: null, connectedAt: now, lastActiveAt: now })
  let listed = true
  let refuse = false
  const patches = []
  const respond = async (route, request) => {
    const path = decodeURIComponent(new URL(request.url()).pathname)
    const method = request.method()
    const json = (data, status = 200) => route.fulfill({ body: JSON.stringify({ data }), status,
      contentType: 'application/json' })
    if (path === `/api/v1/identity/accounts/mailbox:${id}/mail-sync`) return json({
      pollIntervalMinutes: null, defaultPollIntervalMinutes: 10, canManage: true })
    if (path === '/api/v1/identity/accounts/access-check-capability') return json({ allowed: false })
    if (path === `/api/v1/identity/accounts/mailbox:${id}`) return json({ account: account(),
      usedIn: { agents: [], projects: [], automations: [], browsers: [], hiddenCount: 0 } })
    if (path === `/api/v1/identity/accounts/mailbox:${id}/agents`) return json({ subjectId: `mailbox:${id}`,
      rule: 'listed', canManage: true, agents: [], manageReason: null, toolsLabel: 'Mailbox tools' })
    if (path === '/api/v1/comms/mailbox-connections' && method === 'GET') {
      return json({ connections: listed ? [connection] : [] })
    }
    if (path === '/api/v1/identity/accounts') return json({ accounts: listed ? [account()] : [] })
    // The owner of a private mailbox may change everything about its sign-in.
    if (path === `/api/v1/comms/mailbox-connections/${id}` && method === 'GET') {
      // The edit read carries no agent list; JSON drops the undefined key.
      return json({ ...connection, agentIds: undefined, canChangeServers: true, canChangeUsername: true,
        clientsOnly: false })
    }
    if (path === `/api/v1/comms/mailbox-connections/${id}` && method === 'PATCH') {
      const body = request.postDataJSON()
      patches.push(body)
      if (refuse) return route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({
        error: { code: 'CREDENTIAL_REJECTED', message: 'The email address or password was not accepted.' } }) })
      // The typed password is proved and sealed by the server; no read returns it.
      const stored = Object.fromEntries(Object.entries(body).filter(([name]) => name !== 'password'))
      connection = { ...connection, ...stored }
      return json(connection)
    }
    if (path === '/api/v1/comms/mailbox-connections/discover') {
      const body = request.postDataJSON()
      if (body.email !== connection.address) return base.respond(route, request)
      // What discovery answers for an address this person already connected.
      return json({
        authentication: { available: false, strategy: 'manual', unavailableReason: null },
        configurationConfidence: 0, credentialDestinationTrust: 0, domain: 'example.test', email: body.email,
        evidence: [], fallbackConnectors: [],
        existingConnection: { id, kind: 'mailbox_connection', scope: 'user' },
        preferredConnector: { available: false, type: 'manual', unavailableReason: null }, provider: 'generic',
        ui: { providerIcon: 'generic', providerName: 'Email', requiresAdvancedSettings: false,
          requiresManualSettings: true, requiresProviderConfirmation: false },
      })
    }
    return base.respond(route, request)
  }
  return {
    address: connection.address, id, patches, respond, unhandled: base.unhandled,
    listed: (value) => { listed = value },
    rename: (label) => { connection = { ...connection, label } },
    refuse: (value) => { refuse = value },
  }
}
