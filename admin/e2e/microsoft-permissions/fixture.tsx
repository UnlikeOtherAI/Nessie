import {
  APP_CATEGORY_LABELS, type AccountRecord, type AppCategory, type AppListResponse, type AppSummaryRecord,
} from '@nessie/schemas'
import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Route, Routes } from 'react-router-dom'
import { AppsPage } from '../../src/pages/AppsPage'
import { PersonalAccountPage } from '../../src/pages/settings/AccountPage'
import { IntegrationPage } from '../../src/pages/admin/integrations/IntegrationPage'
import { initializeLocalization } from '../../src/i18n/i18n'
import { useTrackLocationKey } from '../../src/navigation/redirect'
import { AuthSessionProvider, useAuthSession } from '../../src/providers/AuthSessionProvider'
import { useTeamContentContext } from '../../src/providers/useTeamContentContext'
import '../../src/styles.css'

/**
 * The Microsoft 365 surfaces over demo data, for the before/after pictures and
 * the headless journey: the Microsoft 365 page, a Microsoft account's
 * Permissions and the built-in rows on Apps. The runner serves the data
 * (`/__ms-fixture/data.json`): the revision's own built-in listing, and the
 * account's capability rows as that revision's server answers them, so the
 * same fixture shows what the base and the branch each serve. Nothing calls
 * Microsoft; Connect lands on a local stand-in.
 */

type Listing = {
  id: string; name: string; slug: string; displayName: string; vendor: string; integration: string
  shortDescription: string; primaryCategory: string; secondaryCategories: string[]; tags: string[]; aliases: string[]
}
type FixtureData = {
  listings: Listing[]
  capabilities: (blocked: string[]) => unknown[]
}
const raw = await (await fetch('/__ms-fixture/data.json')).json() as {
  listings: Listing[]
  grantedScopes: string[]
  capabilities: Array<{ id: string } & Record<string, unknown>>
}
const data: FixtureData = {
  listings: raw.listings,
  capabilities: (blocked) => raw.capabilities.map((capability) => ({
    ...capability, blocked: blocked.includes(capability.id),
  })),
}

const connected = () => sessionStorage.getItem('ms-fixture-connected') === '1'

const account: AccountRecord = {
  actions: ['resync', 'disconnect'], agents: { canManage: false, count: null, rule: 'requester' }, capabilities: [],
  connectedAt: '2026-11-17T09:00:00.000Z', detail: null, id: 'comms:ms-fixture', integration: 'microsoft-365',
  kind: 'comms', label: 'alex@unlikeother.ai', lastActiveAt: '2026-11-17T10:00:00.000Z',
  owner: { displayName: 'Alex', isViewer: true, kind: 'person', userId: 'alex' },
  purpose: 'mail', scope: 'person', service: 'microsoft', serviceName: 'Microsoft 365',
  status: { remedy: 'none', sentence: 'Connected.', word: 'connected' },
}

const GRANTED = raw.grantedScopes
const blocked = (): string[] => JSON.parse(sessionStorage.getItem('ms-fixture-blocked') ?? '["teams.chats.read"]')
const connection = () => ({
  id: 'ms-fixture', provider: 'microsoft', status: 'active', externalTenantId: 'unlikeother.ai',
  externalUserId: 'alex@unlikeother.ai', grantedScopes: GRANTED,
  initialSyncCompletedAt: '2026-11-17T09:05:00.000Z', lastSuccessfulSyncAt: '2026-11-17T10:00:00.000Z',
  resourceCount: 3, syncedResourceCount: 2, createdAt: '2026-11-17T09:00:00.000Z', updatedAt: '2026-11-17T10:00:00.000Z',
  resources: [
    { id: 'r1', resourceType: 'mail_folder', externalId: 'inbox', name: 'Inbox', visibility: 'private', userHasAccess: true, syncEnabled: true },
    { id: 'r2', resourceType: 'mail_folder', externalId: 'archive', name: 'Archive', visibility: 'private', userHasAccess: true, syncEnabled: true },
    { id: 'r3', resourceType: 'mail_folder', externalId: 'junk', name: 'Junk Email', visibility: 'private', userHasAccess: true, syncEnabled: false },
  ],
  recentSyncJobs: [],
  capabilities: data.capabilities(blocked()),
})

const builtinRows = (): AppSummaryRecord[] => data.listings.map((listing) => ({
  aliases: [...listing.aliases], nessieApproved: false, madeByNessie: true, nessieApproval: null,
  appSource: 'nessie', classification: 'nessie_made', authMethod: 'oauth2',
  categories: [listing.primaryCategory, ...listing.secondaryCategories] as AppCategory[],
  connectionCount: listing.integration === 'microsoft-365' && connected() ? 1 : 0,
  displayName: listing.displayName, distribution: 'builtin', featured: false, featuredOrder: null, iconUrl: null,
  id: listing.id, integrationPath: `/admin/apps/integrations/${listing.integration}`, locked: false,
  managedByIntegration: false, name: listing.name, primaryCategory: listing.primaryCategory as AppCategory,
  promptCount: null, resourceCount: null, shortDescription: listing.shortDescription, slug: listing.slug,
  state: listing.integration === 'microsoft-365' && connected() ? 'connected' : 'available',
  tags: [...listing.tags], toolCount: null, trustLevel: 'nessie', vendor: listing.vendor,
} as AppSummaryRecord))

/** The store's search, as its server answers it for these rows: a name, a vendor or an alias. */
const answerApps = (query: string): AppListResponse => {
  const needle = query.trim().toLowerCase()
  const apps = builtinRows().filter((app) => !needle || [app.displayName, app.vendor ?? '', ...app.aliases]
    .some((value) => value.toLowerCase().includes(needle)))
  const categories = [...new Set(apps.map((app) => app.primaryCategory))].map((category) => ({
    category, count: apps.filter((app) => app.primaryCategory === category).length,
    label: APP_CATEGORY_LABELS[category],
  }))
  return { apps, categories, featured: [], installedCount: apps.filter((app) => app.connectionCount > 0).length,
    totalCount: apps.length }
}

const client = {
  get: async (path: string) => {
    const url = new URL(path, location.origin)
    if (url.pathname === '/api/v1/identity/accounts' || path === '/api/v1/identity/accounts?scope=me') {
      return { accounts: connected() && url.searchParams.get('scope') !== 'organisation' ? [account] : [] }
    }
    if (path === '/api/v1/comms/providers') {
      return { providers: [{ provider: 'microsoft', available: true }, { provider: 'google', available: true }] }
    }
    if (path === '/api/v1/comms/connections') return { connections: connected() ? [connection()] : [] }
    if (path === '/api/v1/comms/connections/ms-fixture') return connection()
    if (path === '/api/v1/identity/accounts/comms%3Ams-fixture') return {
      account, usedIn: { agents: [], projects: [], automations: [], browsers: [], hiddenCount: 0 },
    }
    if (path.endsWith('/agents')) return path.startsWith('/api/v1/identity/accounts/')
      ? { agents: [], rule: 'requester', canManage: false, manageReason: 'Your agents use Microsoft 365 when you ask.' }
      : []
    if (url.pathname === '/api/v1/integrations/apps') return answerApps(url.searchParams.get('query') ?? '')
    // The account page's other sections, answered as the server does for a person's own mailbox.
    if (path === '/api/v1/identity/accounts/comms%3Ams-fixture/mail-automation') return { canManage: true,
      defaultAction: 'none', folderActions: {}, agents: [],
      folders: [{ id: 'inbox', name: 'Inbox', excluded: false }, { id: 'junk', name: 'Junk Email', excluded: true }] }
    if (path === '/api/v1/identity/accounts/comms%3Ams-fixture/mail-sync') return { canManage: true,
      defaultPollIntervalMinutes: 10, pollIntervalMinutes: null }
    if (path === '/api/v1/comms/email-signature') return {
      template: { bodyMarkdown: '**{FULL_NAME}**', design: null, applyToAll: false, updatedAt: null },
      fields: [], canManage: false, coverage: { addresses: 1, signing: 0 } }
    if (path === '/api/v1/identity/accounts/comms%3Ams-fixture/signature') return {
      enabled: false, agentIdentity: 'agent', contactUserId: null, agentSubtitle: null }
    if (path === '/api/v1/identity/accounts/access-check-capability') return { allowed: false }
    if (path === '/api/v1/comms/gmail/send-grants') return { grants: [] }
    if (path === '/api/v1/messaging/personal-assistant') return { agent: null }
    if (path.includes('billing')) throw Error('Billing unavailable in fixture')
    console.warn(`microsoft fixture: unexpected GET ${path}`)
    throw Error(`Unexpected GET ${path}`)
  },
  getPage: async (path: string) => {
    if (path === '/api/v1/workflows/workflow-runs?status=failed&countOnly=true') return { data: [], meta: { total: 0 } }
    throw Error(`Unexpected paged GET ${path}`)
  },
  post: async (path: string, body: unknown) => {
    if (path.endsWith('/microsoft/start')) {
      sessionStorage.setItem('ms-fixture-request', JSON.stringify(body))
      return { authorizeUrl: '/microsoft-consent-fixture' }
    }
    throw Error(`Unexpected POST ${path}`)
  },
  patch: async (_path: string, body: { disabledCapabilities: string[] }) => {
    sessionStorage.setItem('ms-fixture-blocked', JSON.stringify(body.disabledCapabilities))
    return connection()
  },
} as unknown as ApiClient

const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })

const Fixture = () => {
  useTrackLocationKey()
  // Match AdminShellEntry. The consent handler belongs to the team that
  // mounted it and ignores a response once that team's context has retired.
  const { me, sessionState } = useAuthSession()
  const content = useTeamContentContext()
  if (sessionState !== 'authenticated' || !me || !content.key) return null
  // The document grows with the page, so a full-page picture shows all of it.
  return <div className="min-h-screen bg-[color:var(--bg)] text-[color:var(--tx)]">
    <main className="min-w-0"><Routes key={content.generation}>
      <Route path="/admin/apps" element={<AppsPage />} />
      <Route path="/admin/apps/integrations/:slug" element={<IntegrationPage />} />
      <Route path="/settings/accounts/:accountId" element={<PersonalAccountPage />} />
    </Routes></main>
  </div>
}

await initializeLocalization()
const root = document.getElementById('root')
if (!root) throw Error('Missing fixture root')
createRoot(root).render(<QueryClientProvider client={queryClient}>
  <AuthSessionProvider><ApiClientProvider client={client}>
    <BrowserRouter><Fixture /></BrowserRouter>
  </ApiClientProvider></AuthSessionProvider>
</QueryClientProvider>)
