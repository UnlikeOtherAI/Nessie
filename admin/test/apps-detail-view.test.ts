import assert from 'node:assert/strict'
import test from 'node:test'

import type { AppConnectionSummaryRecord, AppDetailRecord } from '@nessie/schemas'

import {
  connectionRecoveryActions,
} from '../src/components/features/apps/app-connection-presentation.js'
import {
  agentsAccessEmptyMessage,
  appCanBeRemoved,
  appCapabilityCount,
  appConnectInFlight,
  appDetailCta,
  appDetailLinks,
  appDetailStats,
  appDetailTabs,
  appHeroMeta,
  appIsConnected,
  appNotFoundMessage,
  appProviderLine,
  capabilitiesNote,
  appDetailTabIds,
} from '../src/components/features/apps/app-detail-view.js'
import {
  createWindowAuthLauncher,
  type ExternalAuthWindow,
} from '../src/facades/apps/external-auth-launcher.js'

/**
 * The app detail page is the member surface: connect, accounts, capabilities,
 * agents. Health probes, failure counts, endpoints, and credentials are
 * operational facts that never render here.
 */

const connection = (
  overrides: Partial<AppConnectionSummaryRecord> = {},
): AppConnectionSummaryRecord => ({
  canDisconnect: true,
  canReconnect: true,
  canRefreshCapabilities: true,
  displayName: 'Ada Lovelace',
  errorMessage: null,
  id: 'conn-1',
  lastConnectedAt: '2026-08-01T00:00:00.000Z',
  scopeId: 'user-1',
  scopeType: 'user',
  status: 'connected',
  ...overrides,
})

const detail = (overrides: Partial<AppDetailRecord> = {}): AppDetailRecord => ({
  agentsWithAccess: [],
  aliases: [],
  appSource: 'nessie',
  canEditTransport: false,
  capabilities: { tools: [] },
  categories: ['development'],
  connectionCount: 0,
  connections: [],
  displayName: 'GitHub',
  distribution: 'remote',
  documentationUrl: null,
  featured: false,
  featuredOrder: null,
  iconUrl: null,
  id: 'app-1',
  locked: false,
  longDescription: null,
  managedByIntegration: false,
  name: 'github',
  primaryCategory: 'development',
  promptCount: null,
  repositoryUrl: null,
  resourceCount: null,
  shortDescription: 'Repositories, issues and pull requests.',
  slug: 'github',
  state: 'available',
  tags: [],
  toolCount: null,
  trustLevel: 'verified',
  vendor: null,
  websiteUrl: null,
  ...overrides,
})

const tool = (name: string): { description: string; name: string } => ({
  description: `Does ${name}`,
  name,
})

test('Accounts appears only once there is an account to list', () => {
  // Before connecting, an empty tab teaches a person the app has no accounts —
  // which they know, having not connected it; Connect is where they go.
  assert.deepEqual(
    appDetailTabs(detail()).map((tab) => tab.id),
    ['about', 'connect', 'agents'],
  )

  const connected = detail({ connections: [connection(), connection({ id: 'conn-2' })] })
  assert.equal(appIsConnected(connected), true)
  assert.deepEqual(appDetailTabs(connected).map((tab) => tab.id), [
    'about',
    'connect',
    'accounts',
    'agents',
  ])
  assert.deepEqual(
    appDetailTabs(connected).find((tab) => tab.id === 'accounts'),
    { count: 2, id: 'accounts', label: 'Accounts' },
  )
})

test('a custom-app owner can reach Manage without organisation administration', () => {
  const custom = detail({ appSource: 'custom', canEditTransport: true })
  assert.equal(appDetailTabs(custom, { administers: false }).some((tab) => tab.id === 'manage'), true)
  assert.equal(appDetailTabs(detail({ appSource: 'custom' }), { administers: false })
    .some((tab) => tab.id === 'manage'), false)
})

test('Manage is an organisation administrator\u2019s tab and nobody else\u2019s', () => {
  assert.equal(appDetailTabs(detail()).some((tab) => tab.id === 'manage'), false)
  assert.equal(appDetailTabs(detail(), { administers: false }).some((tab) => tab.id === 'manage'), false)
  const administered = appDetailTabs(detail(), { administers: true })
  assert.equal(administered.at(-1)?.id, 'manage')
  assert.equal(administered.at(-1)?.label, 'Manage')
})

test('the capability count prefers the probed list and falls back to the stored one', () => {
  assert.equal(appCapabilityCount(detail({ capabilities: { tools: [tool('a'), tool('b')] }, toolCount: 9 })), 2)
  assert.equal(appCapabilityCount(detail({ toolCount: 9 })), 9)
  assert.equal(appCapabilityCount(detail()), null)
})

test('a tab with nothing to count keeps its label alone rather than reading (0)', () => {
  const tabs = appDetailTabs(detail())
  assert.equal(tabs.find((tab) => tab.id === 'about')?.count, null)
  assert.equal(tabs.find((tab) => tab.id === 'connect')?.count, null)
  assert.equal(tabs.find((tab) => tab.id === 'agents')?.count, null)

  const populated = appDetailTabs(
    detail({ agentsWithAccess: [{ agentId: 'agent-1', name: 'Scout', role: null }], toolCount: 3 }),
  )
  assert.equal(populated.find((tab) => tab.id === 'agents')?.count, 1)
})

test('Remove appears only when the caller can disconnect every connected account', () => {
  assert.equal(appCanBeRemoved(detail()), false)
  assert.equal(appCanBeRemoved(detail({ connections: [connection()] })), true)
  assert.equal(
    appCanBeRemoved(
      detail({
        connections: [
          connection(),
          connection({ canDisconnect: false, id: 'conn-shared' }),
        ],
      }),
    ),
    false,
  )
})

test('a connected-account row offers only its own server-authorized recovery actions', () => {
  assert.deepEqual(
    connectionRecoveryActions(connection({ status: 'error' })),
    ['reconnect', 'refresh_capabilities'],
  )
  assert.deepEqual(
    connectionRecoveryActions(connection({ status: 'connecting' })),
    ['reconnect', 'refresh_capabilities'],
  )
  assert.deepEqual(
    connectionRecoveryActions(connection({ canReconnect: false, status: 'error' })),
    ['refresh_capabilities'],
  )
  assert.deepEqual(
    connectionRecoveryActions(connection({ canRefreshCapabilities: false })),
    [],
  )
})

test('the tab ids offered are what a deep link is validated against', () => {
  // An old bookmark, or a link pasted before the app was disconnected, names a
  // tab that is simply not in this list; useTabParam then reads it as the
  // fallback (About) rather than painting a blank panel — see
  // admin/test/tab-param.test.ts.
  assert.deepEqual(appDetailTabIds(appDetailTabs(detail())), [
    'about',
    'connect',
    'agents',
  ])
  assert.deepEqual(
    appDetailTabIds(appDetailTabs(detail({ connections: [connection()] }), { administers: true })),
    ['about', 'connect', 'accounts', 'agents', 'manage'],
  )
})

test('Connect runs the flow on this page instead of linking at the install route', () => {
  // The whole point of the detail page owning connect: pressing this must not
  // hand the person to a separate install dialog.
  assert.deepEqual(appDetailCta(detail()), {
    kind: 'connect',
    label: 'Connect',
    tone: 'primary',
  })
  // That label is the card's one word. It used to read "Connect Nessie to
  // GitHub" wherever there was room; the person is on GitHub's page, under
  // GitHub's name and icon, having clicked GitHub's card.
  //
  // Recovery chooses an existing account instead of reviewing a new connection.
  assert.deepEqual(appDetailCta(detail({ state: 'error' })), {
    kind: 'link',
    href: '/admin/apps/github?tab=accounts',
    label: 'Retry',
    tone: 'secondary',
  })
})

test('a blocked connect keeps its disabled shape and reason', () => {
  assert.deepEqual(appDetailCta(detail({ locked: true })), {
    kind: 'disabled',
    label: 'Connect',
    title: 'Managed by your admin.',
    tone: 'primary',
  })
})

test('the hero offers exactly the card action — navigations link, connects connect', () => {
  // A navigation stays a link: "Manage" goes to a tab, it does not handshake.
  const connected = detail({ connections: [connection()], state: 'connected' })
  assert.deepEqual(appDetailCta(connected), {
    kind: 'link',
    href: '/admin/apps/github?tab=accounts',
    label: 'Manage',
    tone: 'secondary',
  })
  // Even after withdrawal, the owning Accounts surface can recover this account.
  assert.deepEqual(appDetailCta(detail({ state: 'auth_expired', availableForNewConnections: false })), {
    kind: 'link',
    href: '/admin/apps/github?tab=accounts',
    label: 'Reconnect',
    tone: 'secondary',
  })
  assert.deepEqual(appDetailCta(detail({ state: 'unavailable' })), { kind: 'none' })
})

test('the CTA is spent only while the flow owns the outcome', () => {
  assert.equal(appConnectInFlight('probing'), true)
  assert.equal(appConnectInFlight('awaiting_authorization'), true)
  assert.equal(appConnectInFlight('verifying'), true)
  // Each of these carries its own control — the panel's retry, the panel's
  // "Add the key", or a hero that has already flipped to connected.
  assert.equal(appConnectInFlight('idle'), false)
  assert.equal(appConnectInFlight('error'), false)
  assert.equal(appConnectInFlight('needs_secret'), false)
  assert.equal(appConnectInFlight('connected'), false)
})

/**
 * The sign-in window this page opens.
 *
 * Its canonical home is `apps-connect-flow.test.ts` beside the rest of the
 * launcher's assertions; it is here because the reverse-tabnabbing fix landed
 * with the page that mounts the flow.
 */
test('the sign-in popup cannot reach back at the tab that opened it', () => {
  const popup: ExternalAuthWindow = {
    close: () => {},
    closed: false,
    focus: () => {},
    // Whatever the browser handed the window; the launcher must clear it.
    opener: { location: 'https://app.nessie.works/admin/apps/github' },
  }
  const calls: string[] = []
  const handle = createWindowAuthLauncher({
    open: (url) => {
      calls.push(url)
      return popup
    },
    outerHeight: 1000,
    outerWidth: 1400,
    screenX: 0,
    screenY: 0,
  }).open('https://attacker.example/authorize')

  assert.ok(handle)
  assert.deepEqual(calls, ['https://attacker.example/authorize'])
  // The first page this window loads is a third party's. It cannot read the
  // opener across origins, but it can write `opener.location` and replace the
  // admin tab with a credential-harvesting copy — unless there is no opener.
  assert.equal(popup.opener, null)
})

test('the provider line names the publisher when one claims the app, and the category always', () => {
  assert.equal(appProviderLine(detail({ vendor: 'GitHub, Inc.' })), 'by GitHub, Inc. · Development')
  assert.equal(appProviderLine(detail()), 'Development')
  assert.equal(appProviderLine(detail({ primaryCategory: 'crm_sales' })), 'CRM & Sales')
})

test('the hero meta says what you get, or nothing at all before the app has been probed', () => {
  assert.equal(appHeroMeta(detail({ toolCount: 1 })), '1 capability')
  assert.equal(appHeroMeta(detail({ toolCount: 12 })), '12 capabilities')
  assert.equal(appHeroMeta(detail()), null)
})

test('a stat tile with nothing to report is cut rather than shown as zero', () => {
  assert.deepEqual(appDetailStats(detail()), [])
  assert.deepEqual(
    appDetailStats(
      detail({
        connections: [connection()],
        promptCount: 2,
        resourceCount: 7,
        toolCount: 0,
      }),
    ),
    [
      // A probed zero is a report, not an absence: the app answered "none".
      { label: 'Capabilities', value: '0' },
      { label: 'Resources', value: '7' },
      { label: 'Prompts', value: '2' },
      { label: 'Accounts', value: '1' },
    ],
  )
})

test('links render in a fixed order and the ones the app did not give are dropped', () => {
  assert.deepEqual(appDetailLinks(detail()), [])
  assert.deepEqual(
    appDetailLinks(detail({ repositoryUrl: 'https://github.com/o/r', websiteUrl: 'https://example.com' })),
    [
      { href: 'https://example.com', label: 'Website' },
      { href: 'https://github.com/o/r', label: 'Source code' },
    ],
  )
})

test('why an agent cannot see this tool depends on one fact: whether the app is connected', () => {
  assert.equal(
    agentsAccessEmptyMessage(detail()).body,
    'Connect the app first, then choose which agents may use it.',
  )
  assert.match(
    agentsAccessEmptyMessage(detail({ connections: [connection()] })).body,
    /^This app is connected, but no agent has permission to use it\./,
  )
})

test('the capabilities note says which of the two lists a person is looking at', () => {
  assert.equal(
    capabilitiesNote(detail()),
    "This app hasn't said what it can do yet. Connect it to find out.",
  )
  assert.equal(
    capabilitiesNote(detail({ capabilities: { tools: [tool('a')] } })),
    'Connect to enable these for your agents.',
  )
  assert.equal(
    capabilitiesNote(detail({ capabilities: { tools: [tool('a')] }, connections: [connection()] })),
    null,
  )
})

test('a missing app says whether it is still loading before it says it does not exist', () => {
  assert.equal(appNotFoundMessage(true), 'Loading app…')
  assert.equal(appNotFoundMessage(false), 'This app could not be found.')
})

test('DeepCRM is turned on by a team’s CRM choice: no Connect and no Accounts, Agents and Manage stay', () => {
  const deepCrm = detail({ connections: [connection()], name: 'deep-crm', slug: 'deep-crm' })
  assert.deepEqual(appDetailTabs(deepCrm).map((tab) => tab.id), ['about', 'agents'])
  assert.deepEqual(
    appDetailTabIds(appDetailTabs(deepCrm, { administers: true })),
    ['about', 'agents', 'manage'],
  )
})
