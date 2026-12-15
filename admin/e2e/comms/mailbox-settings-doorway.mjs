// The reconnect remedy's doorway. A channel whose mailbox the mail server
// turned away offers "Open mailbox settings", and the press opens that
// mailbox's one account page on Company connections
// (`/admin/connections/mailbox:<id>`, docs/standards/connected-mailboxes.md):
// the page that says why it stopped and holds Disconnect, the first half of
// the remedy. The address names the account and nothing else — no team
// override, no anchor on the list.
const assert = (value, message) => { if (!value) throw new Error(message) }

const now = '2026-09-28T10:30:00.000Z'

// What the Accounts API says of a mailbox whose password was refused
// (`mailboxAccountStatus` in api/src/services/accounts/account-status.ts).
const stopped = {
  remedy: 'reconnect',
  sentence: 'Stopped: the mail server refused the password. Disconnect it and connect it again with the current one.',
  word: 'needs_attention',
}

/**
 * The account page's own reads for the enrolled mailbox. The Clients fixture
 * answers Clients; these are Accounts', routed on the page ahead of it and
 * left in place, so a late refetch never reaches the fixture's unhandled list.
 */
const accountPageReads = (fixture) => {
  const { mailbox, team, user } = fixture.ids
  const accountId = `mailbox:${mailbox}`
  const account = {
    id: accountId, kind: 'mailbox', service: 'imap', serviceName: 'Other email provider', purpose: 'mail',
    label: 'New support', detail: 'new@example.com', scope: 'team',
    owner: { kind: 'team', teamId: team, name: 'Support' }, status: stopped,
    capabilities: ['Read and send email'], agents: { rule: 'listed', count: 0, canManage: true },
    actions: ['test', 'disconnect'], integration: null, connectedAt: now, lastActiveAt: null,
  }
  const connection = {
    id: mailbox, scope: 'team', ownerUserId: null, teamId: team, label: account.label,
    address: 'new@example.com', username: 'new@example.com', imapHost: 'imap.example.com', imapPort: 993,
    imapSecurity: 'tls', smtpHost: 'smtp.example.com', smtpPort: 587, smtpSecurity: 'starttls',
    status: 'needs_reauthorization', statusReason: null, lastVerifiedAt: now, createdByUserId: user, agentIds: [],
  }
  const answers = {
    '/api/v1/identity/accounts/access-check-capability': { allowed: false },
    '/api/v1/comms/mailbox-connections': { connections: [connection] },
    [`/api/v1/identity/accounts/${accountId}`]: {
      account, usedIn: { agents: [], automations: [], browsers: [], hiddenCount: 0, projects: [] },
    },
    [`/api/v1/identity/accounts/${accountId}/agents`]: {
      subjectId: accountId, rule: 'listed', canManage: true, manageReason: null, toolsLabel: 'Mailbox tools', agents: [],
    },
    [`/api/v1/identity/accounts/${accountId}/mail-automation`]: {
      canManage: true, defaultAction: 'inherit', folderActions: {}, agents: [],
      folders: [{ id: 'INBOX', name: 'Inbox', excluded: false }],
    },
    [`/api/v1/identity/accounts/${accountId}/mail-sync`]: {
      canManage: true, defaultPollIntervalMinutes: 10, pollIntervalMinutes: null,
    },
  }
  const handler = (route, request) => {
    // An account id travels encoded (`mailbox%3A…`); match it as the API reads it.
    const pathname = decodeURIComponent(new URL(request.url()).pathname)
    const data = request.method() === 'GET' ? answers[pathname] : undefined
    if (data === undefined) return route.fallback()
    return route.fulfill({ body: JSON.stringify({ data }), contentType: 'application/json', status: 200 })
  }
  return { account, accountId, handler }
}

export const walkMailboxSettingsDoorway = async ({ fixture, page, shot }) => {
  const reads = accountPageReads(fixture)
  await page.route('**/api/**', reads.handler)
  await page.getByRole('button', { name: 'Open mailbox settings' }).click()
  await page.waitForURL((url) => url.pathname === `/admin/connections/${reads.accountId}`)
  const address = new URL(page.url())
  assert(address.search === '' && address.hash === '',
    `the mailbox settings doorway added to the account's address: ${address.search}${address.hash}`)
  await page.getByRole('heading', { name: reads.account.label, exact: true }).waitFor()
  await page.getByRole('status').filter({ hasText: stopped.sentence }).waitFor()
  await page.getByTestId('mailbox-account-controls').getByRole('button', { name: 'Disconnect', exact: true }).waitFor()
  await shot(page, 'account-reconnect-settings')
}
