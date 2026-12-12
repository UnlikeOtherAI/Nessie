import {
  APP_CATEGORY_LABELS, type AppCategory, type AppListResponse, type AppSummaryRecord, type AppDetailRecord,
} from '@nessie/schemas'

/**
 * A small app catalogue for the one job this suite gives the Apps page: being
 * photographed before and after its shelf, grid and toolbar were extracted for
 * the Agent Store to share (docs/plans/2026-10-05-agent-store/04-ui.md →
 * "Shared with the App Store"). Three categories, one of them longer than a
 * collapsed shelf, a featured strip, and enough connected apps for Installed.
 */

const SHELF_LIMIT = 12
const PAGE_LIMIT = 48

const id = (index: number): string => `a0000000-0000-4000-8000-${String(index).padStart(12, '0')}`

const app = (
  index: number,
  category: AppCategory,
  name: string,
  overrides: Partial<AppSummaryRecord> = {},
): AppSummaryRecord => ({
  aliases: [],
  nessieApproved: false,
  madeByNessie: false,
  nessieApproval: null,
  appSource: 'mcp_registry',
  authMethod: 'oauth2',
  categories: [category],
  connectionCount: 0,
  displayName: name,
  distribution: 'remote',
  featured: false,
  featuredOrder: null,
  iconUrl: null,
  id: id(index),
  locked: false,
  managedByIntegration: false,
  name: name.toLowerCase().replace(/\s+/g, '-'),
  primaryCategory: category,
  promptCount: null,
  resourceCount: null,
  shortDescription: `${name} for the fixture: one line that is long enough to wrap onto a second line of the card.`,
  slug: name.toLowerCase().replace(/\s+/g, '-'),
  state: 'available',
  tags: [],
  toolCount: 4 + (index % 9),
  trustLevel: index % 4 === 0 ? 'verified' : 'community',
  vendor: 'Fixture Works',
  ...overrides,
})

const named = (category: AppCategory, prefix: string, count: number, start: number): AppSummaryRecord[] =>
  Array.from({ length: count }, (_, offset) => app(start + offset, category, `${prefix} ${offset + 1}`))

const communication = named('communication', 'Chatter', 14, 1)
const development = named('development', 'Forge', 9, 101)
const productivity = named('productivity', 'Planner', 3, 201)

communication[0] = {
  ...communication[0]!, featured: true, featuredOrder: 1, trustLevel: 'nessie',
  madeByNessie: true, appSource: 'nessie_catalog',
}
communication[1] = { ...communication[1]!, appSource: 'nessie_catalog', classification: 'nessie_approved' }
communication[2] = { ...communication[2]!, nessieApproved: true, appSource: 'nessie_catalog' }
communication[3] = { ...communication[3]!, nessieApproved: true, madeByNessie: true, appSource: 'nessie_catalog' }
communication[4] = { ...communication[4]!, trustLevel: 'verified', appSource: 'nessie_catalog' }
communication[1] = { ...communication[1]!, connectionCount: 1, state: 'connected' }
development[0] = {
  ...development[0]!, connectionCount: 2, featured: true, featuredOrder: 2, state: 'multiple_accounts',
}
development[1] = { ...development[1]!, connectionCount: 1, state: 'auth_expired' }
productivity[0] = {
  ...productivity[0]!, distribution: 'builtin', featured: true, featuredOrder: 3, trustLevel: 'nessie',
}

// A built-in app: one of Nessie's own connectors, connected on its Integrations
// page. `?viewer=google-connected` is a person who already has that account.
const googleConnected = new URLSearchParams(location.search).get('viewer') === 'google-connected'
const gmail = app(301, 'communication', 'Gmail', {
  appSource: 'nessie', classification: 'nessie_made', distribution: 'builtin', trustLevel: 'nessie',
  integrationPath: '/admin/apps/integrations/google-workspace', toolCount: null, vendor: 'Google',
  shortDescription: 'Your agents search, read and draft your Gmail. Nessie asks before anything is sent.',
  ...(googleConnected ? { connectionCount: 1, state: 'connected' } : {}),
})

// Slack is built in the same way: its Connect opens the Slack page.
const slack = app(302, 'communication', 'Slack', {
  appSource: 'nessie', classification: 'nessie_made', distribution: 'builtin', trustLevel: 'nessie',
  integrationPath: '/admin/apps/integrations/slack', toolCount: null, vendor: 'Slack',
  shortDescription: 'Your agents search the Slack messages Nessie imports for you, and post as you once you approve.',
})

// Google's file products on the same connector, with the copy of `packages/nessie-apps/apps/google-*.json`.
const GOOGLE_FILE_APPS: ReadonlyArray<readonly [string, string, string]> = [
  ['Google Drive', 'Your agents search your Google Drive and read your files. They change nothing in Drive.',
    'Connect your Google account on the Google Workspace page and allow Drive. The agents you talk to can then '
      + 'search your Drive and shared drives, see a file\'s details and read the text of Google Docs, Sheets, Slides '
      + 'and text files, PDFs and Office documents included. They do not change, move, share or delete anything in '
      + 'Drive.\n\nYour account is used only in your own conversations, when you ask.'],
  ['Google Docs', 'Your agents read your Google Docs, create new ones and add to them. Nessie asks before each change.',
    'Connect your Google account on the Google Workspace page and choose what agents may do. With reading on, the '
      + 'agents you talk to can read a document you link to. With writing on, they create documents in your Drive '
      + 'and add text to the end of one, and Nessie shows you the exact text and asks before each change.\n\n'
      + 'Your account is used only in your own conversations, when you ask.'],
  ['Google Sheets', 'Your agents read your Google Sheets and add or change rows. Nessie asks before each change.',
    'Connect your Google account on the Google Workspace page and choose what agents may do. With reading on, the '
      + 'agents you talk to can list a spreadsheet\'s tabs and read its cells. With changes on, they add rows to a '
      + 'table and replace the values in a range, and Nessie shows you every cell and asks before each change.'
      + '\n\nYour account is used only in your own conversations, when you ask.'],
  ['Google Slides', 'Your agents read the text and speaker notes of your Google Slides.',
    'Connect your Google account on the Google Workspace page and allow Slides. The agents you talk to can then '
      + 'read the text and speaker notes of each slide in a presentation you link to. They do not change '
      + 'presentations.\n\nYour account is used only in your own conversations, when you ask.'],
]
// `?google=operator-default`: the operator has not approved their permissions for the Google sign-in yet.
const operatorDefault = new URLSearchParams(location.search).get('google') === 'operator-default'
const googleFiles = GOOGLE_FILE_APPS.map(([name, shortDescription], index) => app(303 + index, 'files_documents', name, {
  appSource: 'nessie', classification: 'nessie_made', distribution: 'builtin', trustLevel: 'nessie',
  integrationPath: '/admin/apps/integrations/google-workspace', toolCount: null, vendor: 'Google', shortDescription,
  ...(operatorDefault ? { operatorNotEnabled: true as const } : {}),
}))
const LONG_DESCRIPTIONS = new Map(GOOGLE_FILE_APPS.map(([name, , long]) => [name, long]))


const ALL: AppSummaryRecord[] = [...communication, gmail, slack, ...googleFiles, ...development, ...productivity]
const ORDER: AppCategory[] = ['communication', 'files_documents', 'development', 'productivity']
let recoveredAccount = false

export const answerAppReconnect = (path: string) => {
  if (path !== `/api/v1/integrations/app-connections/${id(999)}/reconnect`) return null
  recoveredAccount = true
  return { status: 'connected', connectionId: id(999) }
}

/** Synthetic response states for the public-catalog journey; no production approval is asserted. */
export const answerAppDetail = (slug: string): AppDetailRecord | null => {
  const found = ALL.find((entry) => entry.slug === slug || entry.id === slug)
  if (!found) return null
  const params = new URLSearchParams(location.search)
  const expiredAccount = params.get('viewer') === 'expired' && !recoveredAccount
  const returning = params.get('viewer') === 'returning' || params.get('viewer') === 'expired'
  const expired = params.get('review') === 'expired'
  const withdrawn = params.get('review') === 'withdrawn'
  const approved = found.nessieApproved && !expired && !withdrawn
  return {
    ...found, connectionCount: returning ? 1 : 0,
    state: expiredAccount ? 'auth_expired' : returning ? 'connected' : withdrawn ? 'disabled' : 'available',
    nessieApproved: approved,
    nessieApproval: approved ? {
      testedAt: '2026-10-13T00:00:00.000Z', expiresAt: '2026-11-02T00:00:00.000Z',
      evidenceUrl: 'https://github.com/UnlikeOtherAI/nessie-mcp-catalog/pull/1',
      limitations: ['Synthetic fixture: the linked catalog PR is not a review of this fictional server.'],
    } : null,
    availableForNewConnections: !withdrawn, agentsWithAccess: [], canEditTransport: false, canLock: false,
    capabilities: { tools: [] },
    connections: returning ? [{
      id: id(999), displayName: 'My fixture account', scopeType: 'user', scopeId: id(998),
      status: expiredAccount ? 'expired' : 'connected',
      lastConnectedAt: '2026-10-13T00:00:00.000Z', errorMessage: null,
      canDisconnect: true, canReconnect: true, canRefreshCapabilities: true,
    }] : [],
    locks: [], lockScopes: [], longDescription: LONG_DESCRIPTIONS.get(found.displayName) ?? null,
    websiteUrl: null, documentationUrl: null,
    repositoryUrl: null, setupSurface: null,
  }
}

const counted = (apps: readonly AppSummaryRecord[]): AppListResponse['categories'] =>
  ORDER
    .map((category) => ({
      category,
      count: apps.filter((entry) => entry.primaryCategory === category).length,
      label: APP_CATEGORY_LABELS[category],
    }))
    .filter((entry) => entry.count > 0)

/** `GET /api/v1/integrations/apps` as the store's server answers it: narrowed and counted there, never here. */
export const answerApps = (search: URLSearchParams): AppListResponse => {
  const query = (search.get('query') ?? '').trim().toLowerCase()
  const category = search.get('category') as AppCategory | null
  const installed = search.get('installed') === 'true'
  const offset = Number(search.get('offset') ?? '0')

  const visible = ALL.filter((entry) => !installed || entry.connectionCount > 0)
  const matching = query ? visible.filter((entry) => entry.displayName.toLowerCase().includes(query)) : visible
  const totals = {
    installedCount: ALL.filter((entry) => entry.connectionCount > 0).length,
    totalCount: ALL.length,
  }
  const featured = ALL.filter((entry) => entry.featured)

  if (query) {
    return { apps: matching.slice(0, 100), categories: counted(matching), featured, ...totals }
  }
  if (category) {
    const shelf = matching.filter((entry) => entry.primaryCategory === category)
    return { apps: shelf.slice(offset, offset + PAGE_LIMIT), categories: counted(matching), featured, ...totals }
  }
  if (installed) {
    return { apps: matching.slice(offset, offset + PAGE_LIMIT), categories: counted(matching), featured, ...totals }
  }
  return {
    apps: ORDER.flatMap((entry) => matching.filter((row) => row.primaryCategory === entry).slice(0, SHELF_LIMIT)),
    categories: counted(matching),
    featured,
    ...totals,
  }
}
