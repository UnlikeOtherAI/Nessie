import { createOnboardingFixtures } from '../mailbox-onboarding/fixtures.mjs'

export const createTransferFixture = ({ unknownIdentity = false } = {}) => {
  const base = createOnboardingFixtures()
  const id = '55555555-5555-4555-8555-555555555555'
  const recipientId = '66666666-6666-4666-8666-666666666666'
  const now = '2026-10-12T12:00:00.000Z'
  const connection = { id, scope: 'user', ownerUserId: base.ids.user, teamId: null,
    label: 'Jakub work mail', address: 'jakub@example.test', username: 'jakub@example.test',
    imapHost: 'mail.example.test', imapPort: 993, imapSecurity: 'tls', smtpHost: 'mail.example.test',
    smtpPort: 465, smtpSecurity: 'tls', status: 'active', statusReason: null, lastVerifiedAt: now,
    createdByUserId: base.ids.user, agentIds: [] }
  const account = { id: `mailbox:${id}`, kind: 'mailbox', service: 'imap', serviceName: 'Email', purpose: 'mail',
    label: connection.label, detail: connection.address, scope: 'person',
    owner: { kind: 'person', userId: base.ids.user, displayName: 'Alex Example', isViewer: true },
    status: { word: 'connected', sentence: 'Connected.', remedy: 'none' }, capabilities: ['Read and send mail'],
    agents: { rule: 'listed', count: 0, canManage: true }, actions: ['open_mail', 'test', 'disconnect'],
    integration: null, connectedAt: now, lastActiveAt: now }
  const user = { id: recipientId, displayName: unknownIdentity ? null : 'Jakub Example',
    email: unknownIdentity ? null : 'jakub@example.test', role: 'member',
    channelIds: [], activeStatus: null, createdAt: now, updatedAt: now }
  let transferred = false
  let reject = false
  const requests = []
  const respond = async (route, request) => {
    const path = decodeURIComponent(new URL(request.url()).pathname)
    const json = (data, status = 200) => route.fulfill({ body: JSON.stringify({ data }), status,
      contentType: 'application/json' })
    if (path === `/api/v1/identity/accounts/mailbox:${id}/mail-sync`) return json({
      pollIntervalMinutes: null, defaultPollIntervalMinutes: 10, canManage: true })
    if (path === '/api/v1/identity/accounts/access-check-capability') return json({ allowed: false })
    if (path === `/api/v1/identity/accounts/mailbox:${id}`) return json({ account, usedIn: { agents: [], projects: [], automations: [], browsers: [], hiddenCount: 0 } })
    if (path === `/api/v1/identity/accounts/mailbox:${id}/agents`) return json({ subjectId: account.id,
      rule: 'listed', canManage: true, agents: [], manageReason: null, toolsLabel: 'Mailbox tools' })
    if (path === '/api/v1/comms/mailbox-connections') return json({ connections: transferred ? [] : [connection] })
    if (path === '/api/v1/identity/accounts') return json({ accounts: transferred ? [] : [account] })
    if (path === `/api/v1/comms/mailbox-connections/${id}/transfer-recipients`) return json({ users: [user] })
    if (path === `/api/v1/comms/mailbox-connections/${id}/transfer`) {
      requests.push(request.postDataJSON())
      if (reject) return route.fulfill({ status: 403, contentType: 'application/json',
        body: JSON.stringify({ error: { code: 'NOT_PERMITTED', message: 'Recipient is no longer a member.' } }) })
      transferred = true
      return json({ transferred: true })
    }
    return base.respond(route, request)
  }
  return { id, recipientId, requests, respond, reject: (value) => { reject = value } }
}
