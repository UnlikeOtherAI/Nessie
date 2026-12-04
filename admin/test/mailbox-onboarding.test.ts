import assert from 'node:assert/strict'
import test from 'node:test'
import { catalogText } from './support/localization-assertions.js'

import type {
  MailboxConnectionDiagnosis,
  MailboxConnectionRecord,
  MailboxDiscoveryResult,
} from '../src/lib/api-client.js'
import {
  mailboxEditChanges, mailboxEditFailureMessage, mailboxEditNeedsPassword, mailboxEditProblem, mailboxEditValues,
} from '../src/components/features/mailbox-connections/mailbox-edit.js'
import { mailboxEditPageTools } from '../src/components/features/mailbox-connections/mailbox-edit-page-tools.js'
import { mailboxDiscoveryRequest } from '../src/facades/mailbox-connections/hooks.js'
import {
  commsOAuthProvider,
  existingMailboxPath,
  failingLeg,
  mailboxConnectionDiagnosis,
  nextStepAfterConnectFailure,
  appPasswordAccountName,
  appPasswordPageUrl,
  appPasswordPages,
  hasTrustedMailboxConfiguration,
  isUsableEmailAddress,
  mailboxAddressDomain,
  mailboxConnectFailureMessage,
  mailboxErrorCode,
  mailboxErrorMessage as translatedMailboxErrorMessage,
  mailboxTechnicalDetails,
  nextMailboxOnboardingStep,
  providerIcon,
  shouldDiscoverMailbox,
} from '../src/components/features/mailbox-connections/mailbox-onboarding.js'

const mailboxErrorMessage = (cause: unknown, fallback: string): string =>
  translatedMailboxErrorMessage(cause, fallback, (key) => catalogText('mailConnections', key))

const discovery = (overrides: Partial<MailboxDiscoveryResult> = {}): MailboxDiscoveryResult => ({
  authentication: { available: false, strategy: 'manual', unavailableReason: null },
  configurationConfidence: 0,
  credentialDestinationTrust: 0,
  domain: 'example.com',
  email: 'name@example.com',
  evidence: [],
  fallbackConnectors: [],
  preferredConnector: { available: false, type: 'manual', unavailableReason: null },
  provider: 'generic',
  ui: {
    providerIcon: 'generic',
    providerName: 'Example Mail',
    requiresAdvancedSettings: false,
    requiresManualSettings: false,
    requiresProviderConfirmation: false,
  },
  ...overrides,
})

test('Continue only accepts a syntactically usable email address', () => {
  assert.equal(isUsableEmailAddress('person@example.com'), true)
  assert.equal(isUsableEmailAddress('person@localhost'), false)
  assert.equal(isUsableEmailAddress('not an address'), false)
})

test('discovery omits an absent team id from the strict request body', () => {
  assert.deepEqual(mailboxDiscoveryRequest({
    email: 'person@example.com',
    scope: 'user',
  }), {
    email: 'person@example.com',
    scope: 'user',
  })
  assert.deepEqual(mailboxDiscoveryRequest({
    email: 'support@example.com',
    scope: 'team',
    teamId: '6a7f5e1c-1d7b-4aa5-8b0f-01951a8ce3ad',
  }), {
    email: 'support@example.com',
    scope: 'team',
    teamId: '6a7f5e1c-1d7b-4aa5-8b0f-01951a8ce3ad',
  })
})

test('a provider label does not imply personal OAuth is available', () => {
  const unavailableGoogle = discovery({
    authentication: { available: false, strategy: 'oauth2', unavailableReason: 'not_configured' },
    provider: 'google',
  })
  assert.equal(commsOAuthProvider(unavailableGoogle, 'user'), null)

  const availableGoogle = discovery({
    authentication: { available: true, strategy: 'oauth2', unavailableReason: null },
    provider: 'google',
  })
  assert.equal(commsOAuthProvider(availableGoogle, 'user'), 'google')
  assert.equal(commsOAuthProvider(availableGoogle, 'team'), 'google')
  assert.equal(commsOAuthProvider(unavailableGoogle, 'team'), null)
  assert.equal(commsOAuthProvider({ ...availableGoogle, provider: 'microsoft' }, 'team'), null)
})

test('the server-owned trusted configuration is enough for the credential path', () => {
  const trusted = discovery({
    trustedImapSmtp: {
      imap: { host: 'imap.example.com', port: 993, security: 'tls' },
      smtp: { host: 'smtp.example.com', port: 587, security: 'starttls' },
      username: 'local_part',
    },
  })
  assert.equal(hasTrustedMailboxConfiguration(trusted), true)
})

test('unavailable native OAuth requires an explicit advanced-settings choice', () => {
  const unavailableNative = discovery({
    authentication: { available: false, strategy: 'oauth2', unavailableReason: 'not_configured' },
    provider: 'microsoft',
    trustedImapSmtp: {
      imap: { host: 'imap.example.com', port: 993, security: 'tls' },
      smtp: { host: 'smtp.example.com', port: 587, security: 'starttls' },
      username: 'email_address',
    },
    ui: {
      providerIcon: 'microsoft',
      providerName: 'Microsoft',
      requiresAdvancedSettings: true,
      requiresManualSettings: false,
      requiresProviderConfirmation: false,
    },
  })

  assert.equal(nextMailboxOnboardingStep(unavailableNative, 'user'), 'shared-credential')
})

test('Google OAuth is reachable from team email setup even with an IMAP fallback', () => {
  const nativeGoogle = discovery({
    authentication: { available: true, strategy: 'oauth2', unavailableReason: null },
    provider: 'google',
    trustedImapSmtp: {
      imap: { host: 'imap.example.com', port: 993, security: 'tls' },
      smtp: { host: 'smtp.example.com', port: 587, security: 'starttls' },
      username: 'email_address',
    },
  })
  assert.equal(nextMailboxOnboardingStep(nativeGoogle, 'user'), 'start')
  assert.equal(nextMailboxOnboardingStep(nativeGoogle, 'team'), 'start')
})

test('an existing discovered connection stops before any authentication route', () => {
  const existingNative = discovery({
    authentication: { available: true, strategy: 'oauth2', unavailableReason: null },
    existingConnection: { id: 'native-connection', kind: 'comms_connection' },
    provider: 'google',
  })
  assert.equal(nextMailboxOnboardingStep(existingNative, 'user'), 'existing')
})

test('only the address-first screen launches background discovery', () => {
  assert.equal(shouldDiscoverMailbox('start'), true)
  assert.equal(shouldDiscoverMailbox('password'), false)
  assert.equal(shouldDiscoverMailbox('manual'), false)
})

test('connection errors name the remedy without blaming an unclassified test failure', () => {
  assert.equal(
    mailboxErrorMessage({ code: 'CREDENTIAL_REJECTED' }, 'Could not connect this mailbox.'),
    'Your email address or password was not accepted.',
  )
  assert.equal(
    mailboxErrorMessage({ code: 'INVALID_CERTIFICATE' }, 'Could not connect this mailbox.'),
    'We cannot connect securely to this mail server.',
  )
  assert.equal(
    mailboxErrorMessage({ code: 'SERVER_UNAVAILABLE' }, 'Could not connect this mailbox.'),
    'We found your email settings, but could not connect to the server.',
  )
  assert.equal(
    mailboxErrorMessage({ code: 'TEST_FAILED' }, 'Could not connect this mailbox.'),
    'Could not complete the mailbox connection test.',
  )
})

test('a refusal where neither leg reached a server says none was found, not that settings were', () => {
  const say = (diagnosis: MailboxConnectionDiagnosis | null) => mailboxConnectFailureMessage(
    { code: 'SERVER_UNAVAILABLE' }, diagnosis, 'Could not connect this mailbox.',
    (key) => catalogText('mailConnections', key))
  const nothing: MailboxConnectionDiagnosis = {
    imap: { failure: 'unreachable', ok: false },
    smtp: { failure: 'no_candidate', ok: false },
  }
  assert.equal(say(nothing), 'We could not find a mail server for this address.')
  // One leg answered, or a server answered and refused: something was found.
  const oneLeg: MailboxConnectionDiagnosis = {
    imap: { host: 'mail.example.com', ok: true, port: 993 },
    smtp: { failure: 'unreachable', ok: false },
  }
  assert.equal(say(oneLeg), 'We found your email settings, but could not connect to the server.')
  assert.equal(say({ imap: { failure: 'insecure', ok: false }, smtp: { failure: 'unreachable', ok: false } }),
    'We found your email settings, but could not connect to the server.')
  // No diagnosis: the code alone decides, as before.
  assert.equal(say(null), 'We found your email settings, but could not connect to the server.')
})

test('app-password guidance names the detected provider account', () => {
  const fastmail = discovery({
    authentication: { available: true, strategy: 'app_password', unavailableReason: null },
    provider: 'fastmail',
    ui: {
      providerIcon: 'fastmail',
      providerName: 'Fastmail',
      requiresAdvancedSettings: false,
      requiresManualSettings: false,
      requiresProviderConfirmation: false,
    },
  })
  assert.equal(appPasswordAccountName(fastmail), 'Fastmail account')
  assert.equal(appPasswordAccountName(discovery({ provider: 'apple' })), 'Apple Account')
})

test('an abandoned or refused sign-in is explained, never left as a raw failure', () => {
  const fallback = 'Could not connect this mailbox.'
  assert.equal(
    mailboxErrorMessage({ code: 'OAUTH_CANCELLED' }, fallback),
    'Connection wasn’t completed.',
  )
  assert.equal(
    mailboxErrorMessage({ code: 'access_denied' }, fallback),
    'We need permission to access your email to connect this account.',
  )
  assert.equal(
    mailboxErrorMessage({ code: 'ADMIN_BLOCKED' }, fallback),
    'Your organisation doesn’t currently allow this app to access email.',
  )
  assert.equal(
    mailboxErrorMessage({ code: 'APP_PASSWORD_REQUIRED' }, fallback),
    'This provider requires an app-specific password.',
  )
  assert.equal(
    mailboxErrorMessage({ code: 'RATE_LIMITED' }, fallback),
    'Your email provider is temporarily unavailable.',
  )
  assert.equal(
    mailboxErrorMessage({ code: 'PROVIDER_UNAVAILABLE' }, fallback),
    'Your email provider is temporarily unavailable.',
  )
  assert.equal(mailboxErrorMessage({ code: 'SOMETHING_NEW' }, fallback), fallback)
  assert.equal(mailboxErrorMessage(new Error('offline'), fallback), fallback)
})

test('a mail-server outage keeps its own copy, distinct from a provider outage', () => {
  const fallback = 'Could not connect this mailbox.'
  assert.equal(
    mailboxErrorMessage({ code: 'SERVER_UNAVAILABLE' }, fallback),
    'We found your email settings, but could not connect to the server.',
  )
})

test('a quotable error code is sanitised, never echoed as the server wrote it', () => {
  assert.equal(mailboxErrorCode({ code: 'access-denied' }), 'ACCESS_DENIED')
  assert.equal(mailboxErrorCode({ code: '  consent denied  ' }), 'CONSENT_DENIED')
  assert.equal(mailboxErrorCode({ code: '<b>oops</b>' }), 'B_OOPS_B')
  assert.equal(mailboxErrorCode({ code: '' }), null)
  assert.equal(mailboxErrorCode(new Error('offline')), null)
  assert.equal(mailboxErrorCode(null), null)
  assert.equal(mailboxErrorCode({ code: 'A'.repeat(200) })?.length, 64)
})

test('an app-password screen links only to a verified provider page', () => {
  assert.equal(
    appPasswordPageUrl(discovery({ provider: 'apple' })),
    'https://account.apple.com',
  )
  assert.equal(
    appPasswordPageUrl(discovery({ provider: 'google' })),
    'https://myaccount.google.com/apppasswords',
  )
  assert.equal(
    appPasswordPageUrl(discovery({ provider: 'fastmail' })),
    'https://app.fastmail.com/settings/security',
  )
  assert.equal(
    appPasswordPageUrl(discovery({ provider: 'yahoo' })),
    'https://login.yahoo.com/account/security',
  )
  assert.equal(appPasswordPageUrl(discovery({ provider: 'zoho' })), 'https://accounts.zoho.com')

  // Unverified providers get guidance without a link rather than a guess.
  assert.equal(appPasswordPageUrl(discovery({ provider: 'generic' })), null)
  assert.equal(appPasswordPageUrl(discovery({ provider: 'unknown' })), null)
  assert.equal(appPasswordPageUrl(discovery({ provider: 'microsoft' })), null)
  for (const url of Object.values(appPasswordPages)) {
    assert.equal(String(url).startsWith('https://'), true)
  }
})

test('technical details carry the domain and the evidence, never the person', () => {
  const lines = mailboxTechnicalDetails({
    address: 'accounts.payable@example.com',
    code: 'DISCOVERY_FAILED',
    result: discovery({
      configurationConfidence: 0.82,
      credentialDestinationTrust: 0.4,
      evidence: [
        { provider: 'generic', score: 60, source: 'provider_registry', trustedForCredentials: true },
        { score: 20, source: 'mx_fingerprint', trustedForCredentials: false },
      ],
    }),
  })

  assert.deepEqual(lines, [
    'Error code: DISCOVERY_FAILED',
    'Domain: example.com',
    'Configuration confidence: 82%',
    'Credential destination trust: 40%',
    'Evidence: provider_registry 60 · trusted, mx_fingerprint 20',
  ])
  assert.equal(lines.some((line) => line.includes('accounts.payable')), false)
})

test('technical details still name the domain when discovery never returned', () => {
  assert.deepEqual(
    mailboxTechnicalDetails({ address: 'person@Example.COM', code: 'TEST_FAILED', result: null }),
    ['Error code: TEST_FAILED', 'Domain: example.com'],
  )
  assert.deepEqual(mailboxTechnicalDetails({ address: '', code: null, result: null }), [])
  assert.equal(mailboxAddressDomain('not-an-address'), null)
})

// The step used to scroll to an anchor that only the account's own page
// carries, so "Open existing" did nothing from chat, Clients or settings.
test('an already connected account opens on its own page, from any doorway', () => {
  assert.equal(
    existingMailboxPath({ id: 'native-connection', kind: 'comms_connection' }),
    '/settings/accounts/comms:native-connection',
  )
  assert.equal(
    existingMailboxPath({ id: 'live-connection', kind: 'mailbox_connection', scope: 'user' }),
    '/settings/accounts/mailbox:live-connection',
  )
  assert.equal(
    existingMailboxPath({ id: 'team-connection', kind: 'mailbox_connection', scope: 'team' }),
    '/admin/connections/mailbox:team-connection',
  )
})

test('a provider mark is a brand icon, and an unknown provider gets the envelope', () => {
  assert.equal(providerIcon('google').iconName, 'google')
  assert.equal(providerIcon('microsoft').iconName, 'microsoft')
  // The address screen labels the row iCloud; discovery calls the same brand
  // apple. Both must land on the same mark.
  assert.equal(providerIcon('icloud').iconName, providerIcon('apple').iconName)
  assert.equal(providerIcon('yahoo').iconName, 'yahoo')
  // Every discovery icon without a brand mark, and anything unrecognised,
  // falls back rather than rendering an initial next to real logos.
  assert.equal(providerIcon('fastmail').iconName, 'envelope')
  assert.equal(providerIcon('zoho').iconName, 'envelope')
  assert.equal(providerIcon('generic').iconName, 'envelope')
  assert.equal(providerIcon('nothing-like-this').iconName, 'envelope')
})

test('a deployment that never configured a provider does not invite a retry', () => {
  assert.equal(
    mailboxErrorMessage({ code: 'PROVIDER_NOT_CONFIGURED' }, 'Connection was not started.'),
    'Sign-in with this provider has not been set up on this Nessie server. '
      + 'An administrator has to register it first.',
  )
  assert.equal(
    mailboxErrorMessage({ code: 'NOT_IMPLEMENTED' }, 'Connection was not started.'),
    'Connecting this provider is not available yet.',
  )
  assert.equal(
    mailboxErrorMessage({ code: 'PUBLIC_ORIGIN_NOT_CONFIGURED' }, 'Connection was not started.'),
    'This server does not know its own public address, so sign-in cannot start. '
      + 'An administrator has to set it.',
  )
})

const diagnosis = (
  imap: MailboxConnectionDiagnosis['imap'],
  smtp: MailboxConnectionDiagnosis['smtp'],
): MailboxConnectionDiagnosis => ({ imap, smtp })

const reached = { host: 'imap.example.com', ok: true, port: 993 } as const
const missing = { failure: 'unreachable', host: 'smtp.example.com', ok: false } as const

test('an undiscoverable domain now asks for a password, not for ten server fields', () => {
  const unknown = discovery({
    ui: {
      providerIcon: 'generic',
      providerName: 'Example Mail',
      requiresAdvancedSettings: false,
      // The old behaviour: this alone sent somebody to the advanced form before
      // anything had been tried. The connect route resolves endpoints now.
      requiresManualSettings: true,
      requiresProviderConfirmation: false,
    },
  })
  assert.equal(nextMailboxOnboardingStep(unknown, 'user'), 'password')
})

test('the failing leg is named only when exactly one of them failed', () => {
  assert.equal(failingLeg(diagnosis(reached, missing)), 'smtp')
  assert.equal(failingLeg(diagnosis({ ...missing, host: 'imap.example.com' }, { ...reached, host: 'smtp.example.com' })), 'imap')
  assert.equal(failingLeg(diagnosis(reached, { ...reached, host: 'smtp.example.com' })), null)
  assert.equal(failingLeg(diagnosis({ ...missing }, { ...missing })), null)
})

test('one working leg escalates to that leg alone, never to the whole form', () => {
  assert.equal(nextStepAfterConnectFailure('password', diagnosis(reached, missing)), 'leg')
  assert.equal(nextStepAfterConnectFailure('server', diagnosis(reached, missing)), 'leg')
})

test('the password screen escalates to one mail server before the full form', () => {
  const bothMissing = diagnosis({ failure: 'unreachable', ok: false }, { failure: 'unreachable', ok: false })
  assert.equal(nextStepAfterConnectFailure('password', bothMissing), 'server')
  assert.equal(nextStepAfterConnectFailure('server', bothMissing), 'manual')
})

test('a step never repeats itself: the leg screen escalates to the full form', () => {
  assert.equal(nextStepAfterConnectFailure('leg', diagnosis(reached, missing)), 'manual')
})

test('a rejected credential keeps the person where they are', () => {
  const rejected = diagnosis(
    { failure: 'credential_rejected', ok: false },
    { failure: 'credential_rejected', ok: false },
  )
  // Every other screen would ask them to fix settings that are not broken.
  assert.equal(nextStepAfterConnectFailure('password', rejected), 'password')
  assert.equal(nextStepAfterConnectFailure('leg', rejected), 'leg')
  assert.equal(nextStepAfterConnectFailure('manual', rejected), 'manual')
})

test('a refusal with no diagnosis falls forward rather than stalling', () => {
  assert.equal(nextStepAfterConnectFailure('password', null), 'server')
  assert.equal(nextStepAfterConnectFailure('manual', null), 'manual')
})

test('the diagnosis is parsed off the refusal, and a wrong shape is refused', () => {
  const details = diagnosis(reached, missing)
  assert.deepEqual(mailboxConnectionDiagnosis({ details }), details)
  assert.equal(mailboxConnectionDiagnosis({ details: { imap: 'yes' } }), null)
  assert.equal(mailboxConnectionDiagnosis({ message: 'no details at all' }), null)
  assert.equal(mailboxConnectionDiagnosis(null), null)
})

const connected: MailboxConnectionRecord = {
  address: 'name@example.com', agentIds: [], createdByUserId: null, id: 'mailbox', imapHost: 'imap.example.com',
  imapPort: 993, imapSecurity: 'tls', label: 'Work mail', lastVerifiedAt: null, ownerUserId: 'owner',
  scope: 'user', smtpHost: 'smtp.example.com', smtpPort: 465, smtpSecurity: 'tls', status: 'active',
  statusReason: null, teamId: null, username: 'name@example.com',
}

// The route keeps what it is not given and proves what it is, so the form must
// send a rename alone and must never post a value the person did not change.
test('an edit sends only what the person changed, and nothing when they changed nothing', () => {
  const opened = mailboxEditValues(connected)
  assert.equal(opened.password, '', 'the stored password is never read back into a form')
  assert.deepEqual(mailboxEditChanges(connected, opened), {})
  assert.deepEqual(mailboxEditChanges(connected, { ...opened, label: '  Front desk ' }), { label: 'Front desk' })
  assert.deepEqual(mailboxEditChanges(connected, { ...opened, password: 'new password' }), { password: 'new password' })
  // An emptied name or username is what it is on connect: the address. Never a silent no-op.
  const named = { ...connected, label: 'Work mail', username: 'legacy-login' }
  assert.deepEqual(mailboxEditChanges(named, { ...mailboxEditValues(named), label: '', username: ' ' }),
    { label: 'name@example.com', username: 'name@example.com' })
  assert.deepEqual(mailboxEditChanges(connected, { ...opened, username: ' ' }), {},
    'a username that already is the address has nothing to change')
})

test('a host retyped in other letter case is not a move', () => {
  const opened = mailboxEditValues(connected)
  const retyped = mailboxEditChanges(connected, { ...opened, imapHost: ' IMAP.Example.COM ' })
  assert.deepEqual(retyped, {}, 'the server compares host names without letter case, and so does the form')
  assert.equal(mailboxEditNeedsPassword(retyped), false)
})

test('nothing a person typed is dropped in silence', () => {
  const opened = mailboxEditValues(connected)
  assert.equal(mailboxEditProblem(connected, opened), null)
  assert.equal(mailboxEditProblem(connected, { ...opened, imapPort: 'not a port' }), 'port')
  assert.equal(mailboxEditProblem(connected, { ...opened, smtpPort: '99999' }), 'port')
  assert.equal(mailboxEditProblem(connected, { ...opened, smtpPort: '' }), 'port',
    'an emptied port beside a server that stayed has no meaning')
  assert.equal(mailboxEditProblem(connected, { ...opened, smtpHost: 'smtp.example.org', smtpPort: '' }), null,
    'beside a server that moved, empty means work the new one out')
  assert.equal(mailboxEditProblem(connected, { ...opened, imapHost: ' ' }), 'server')
})

test('a refused edit says what refused, in an edit’s own words', () => {
  const say = (cause: unknown, details: MailboxConnectionDiagnosis | null, canChangeServers = true,
    clientsOnly = false) => mailboxEditFailureMessage(cause, details,
    { canChangeServers, canChangeUsername: canChangeServers && !clientsOnly, clientsOnly },
    (key) => catalogText('mailConnections', key))
  assert.equal(say({ code: 'PASSWORD_REQUIRED' }, null), 'Enter the mailbox password to save these settings.',
    'a missing stored password is not a wrong one')
  assert.equal(say({ code: 'CREDENTIAL_REJECTED' }, null),
    'The mail server did not accept this username and password.')
  assert.equal(say({ code: 'SERVER_UNAVAILABLE' }, diagnosis(reached, missing)),
    'Nessie could not connect to the outgoing mail server. Check its address, port and security.')
  assert.equal(say({ code: 'SERVER_UNAVAILABLE' }, diagnosis(missing, reached)),
    'Nessie could not connect to the incoming mail server. Check its address, port and security.')
  assert.equal(say({ code: 'SERVER_UNAVAILABLE' }, diagnosis(missing, missing)),
    'Nessie could not connect to these mail servers. Check their addresses, ports and security.')
  assert.equal(say({ code: 'SERVER_UNAVAILABLE' }, null),
    'Nessie could not connect to these mail servers. Check their addresses, ports and security.')
  assert.equal(say({ code: 'INVALID_CERTIFICATE' }, diagnosis({ failure: 'insecure', ok: false }, reached)),
    'We cannot connect securely to this mail server.')
  assert.equal(say({ code: 'NOT_PERMITTED' }, null, false),
    'Only an owner or admin can change this shared mailbox’s mail servers or username.')
  assert.equal(say({ code: 'NOT_PERMITTED' }, null, true, true),
    'This mailbox signs in as its own address, on mail servers of its own domain.')
  assert.equal(say({ code: 'NOT_PERMITTED' }, null, false, true),
    'This mailbox signs in as its own address, on its provider’s mail servers.')
  assert.equal(say({ code: 'CONNECTION_NOT_FOUND' }, null),
    'This email account changed while you were editing. Close this and open Edit again.')
  assert.equal(say({ code: 'RATE_LIMITED' }, null),
    'Nessie has checked this mailbox’s sign-in too many times. Try again in a few minutes.')
  assert.equal(say({ code: 'VALIDATION_ERROR' }, null), 'Could not save these settings.')
})

test('a server moved to another host does not carry the old server’s port with it', () => {
  const opened = mailboxEditValues(connected)
  assert.deepEqual(mailboxEditChanges(connected, { ...opened, imapHost: 'mail.example.org' }),
    { imapHost: 'mail.example.org' }, 'the untouched port is left out, so the server works the new one out')
  assert.deepEqual(mailboxEditChanges(connected, { ...opened, smtpPort: '587', smtpSecurity: 'starttls' }),
    { smtpPort: 587, smtpSecurity: 'starttls' })
})

test('moving a mail server asks for the password before anything is sent', () => {
  const opened = mailboxEditValues(connected)
  const moved = mailboxEditChanges(connected, { ...opened, smtpHost: 'smtp.example.org' })
  assert.equal(mailboxEditNeedsPassword(moved), true, 'a stored password is never sent to a new host')
  assert.equal(mailboxEditNeedsPassword({ ...moved, password: 'typed' }), false)
  assert.equal(mailboxEditNeedsPassword(mailboxEditChanges(connected, { ...opened, smtpPort: '587' })), false,
    'the same host on another port needs nothing more')
})

// What a program on the page can do with Edit: the form's own read and save, never a password or a server.
test('the Edit page tools read and save as the form does, and take no password or mail server', async () => {
  const saved: unknown[] = []
  let present = true
  const [read, save] = mailboxEditPageTools({
    available: () => present,
    read: async () => ({ ...connected, canChangeServers: true, canChangeUsername: true, clientsOnly: false }),
    save: async (changes) => {
      saved.push(changes)
      if ('username' in changes) throw Object.assign(new Error('refused'), { code: 'not_permitted' })
      return { label: changes.label ?? connected.label, status: 'active' }
    },
  })
  const signal = new AbortController().signal
  assert.deepEqual([read?.name, save?.name], ['email_account_settings_read', 'email_account_settings_save'])
  const properties = Object.keys((save!.inputSchema as { properties: object }).properties).sort()
  assert.deepEqual(properties, ['imapPort', 'imapSecurity', 'label', 'smtpPort', 'smtpSecurity', 'username'])
  const observed = await read!.execute({}, { signal }) as { status: string; account: Record<string, unknown> }
  assert.equal(observed.status, 'observed')
  assert.equal(observed.account.label, 'Work mail')
  assert.equal('password' in observed.account, false)
  assert.equal('agentIds' in observed.account, false)
  assert.deepEqual(await save!.execute({ label: ' Front desk ' }, { signal }),
    { status: 'dispatched', label: 'Front desk', state: 'active' })
  assert.deepEqual(saved, [{ label: 'Front desk' }], 'only what was asked, as the form sends it')
  for (const forbidden of [{ password: 'guess' }, { imapHost: 'mail.elsewhere.test' }, {}, { smtpPort: 70_000 }]) {
    assert.deepEqual(await save!.execute(forbidden, { signal }), { status: 'failed', error: 'invalid_changes' })
  }
  assert.equal(saved.length, 1, 'a refused argument reaches no save')
  assert.deepEqual(await save!.execute({ username: 'somebody-else' }, { signal }),
    { status: 'failed', error: 'not_permitted' }, 'the route’s refusal, by its code')
  present = false
  assert.deepEqual(await read!.execute({}, { signal }), { status: 'failed', error: 'current_email_account_required' })
  assert.deepEqual(await save!.execute({ label: 'Gone' }, { signal }),
    { status: 'failed', error: 'current_email_account_required' })
})
