import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  billingCreditsV1ConformanceFixture,
  billingRecurringAddonV1ConformanceFixtures,
  billingStatementV2ConformanceFixture,
  billingOrganisationOverviewV1ConformanceFixture,
  type BillingRecurringAddonsManagerV1,
  type BillingStatementV2,
} from '@unlikeotherai/billing-statement-protocol'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'

import { BillingRecoveryNotice } from '../../src/components/features/billing/BillingRecoveryNotice'
import { UoaOrganisationBillingOverview } from '../../src/components/features/billing/UoaOrganisationBillingOverview'
import { billingCapabilityKey } from '../../src/facades/billing/hooks'
import { isManagerCredits } from '../../src/facades/billing/credit-offers'
import { initializeLocalization } from '../../src/i18n/i18n'
import '../../src/styles.css'

// The globals each shell publishes before the hosted admin loads: the iOS and
// Android apps through the React Native WebView, Nessie Desktop through its
// Tauri init script. `web` publishes nothing.
const shells: Record<string, Record<string, unknown>> = {
  web: {},
  ios: {
    ReactNativeWebView: { postMessage: () => undefined },
    __nessieNativeShell: { formFactor: 'phone', platform: 'ios' },
  },
  android: {
    ReactNativeWebView: { postMessage: () => undefined },
    __nessieNativeShell: { formFactor: 'phone', platform: 'android' },
  },
  'mac-app-store': { __nessieAppStore: true, __nessieDesktopPlatform: 'macos', __nessieDirectUpdater: false },
  'mac-direct': { __nessieAppStore: false, __nessieDesktopPlatform: 'macos', __nessieDirectUpdater: true },
}
const shell = new URLSearchParams(location.search).get('shell') ?? 'web'
Object.assign(window, shells[shell])
const authority = new URLSearchParams(location.search).get('authority') ?? 'org-admin'

const scope = {
  organisationId: 'fixture-organisation',
  teamId: 'fixture-team',
  tokenVersion: 1,
  userId: 'fixture-user',
}
const statement: BillingStatementV2 = {
  ...billingStatementV2ConformanceFixture,
  product: { ...billingStatementV2ConformanceFixture.product, identifier: 'nessie', name: 'Nessie' },
  plan: { ...billingStatementV2ConformanceFixture.plan, display_name: 'Standard' },
  actions: billingStatementV2ConformanceFixture.actions.map((action) => ({
    ...action, enabled: true, disabled_reason: null,
  })),
}
// One add-on the team already has (cancel) and one it could buy (subscribe).
const ownedAddon = billingRecurringAddonV1ConformanceFixtures.recurring_addons
  .offers[0] as BillingRecurringAddonsManagerV1['offers'][number]
const addons: BillingRecurringAddonsManagerV1 = {
  ...(billingRecurringAddonV1ConformanceFixtures.recurring_addons as BillingRecurringAddonsManagerV1),
  offers: [
    { ...ownedAddon, actions: ownedAddon.actions.filter((action) => action.id === 'cancel') },
    {
      ...ownedAddon,
      id: 'rao_deepwater_priority_v1',
      key: 'priority',
      name: 'Priority research',
      description: 'Run this team’s DeepWater research ahead of the queue.',
      benefits: ['Priority queue'],
      entitlement: { state: 'inactive', display_status: 'Not subscribed', description: 'Available to this team.' },
      subscription: null,
      actions: ownedAddon.actions.filter((action) => action.id === 'subscribe')
        .map((action) => ({ ...action, enabled: true, disabled_reason: null })),
    },
  ],
}
const overview = structuredClone(billingOrganisationOverviewV1ConformanceFixture)
overview.sections.subscription = { state: 'confirmed', message: 'Current organisation subscription.', data: {
  plan: statement.plan, collection: statement.collection, subscription: statement.subscription,
  capabilities: statement.capabilities, actions: statement.actions,
} }
const credit = billingCreditsV1ConformanceFixture
if (!isManagerCredits(credit)) throw new Error('The purchase fixture requires manager funding options')
overview.financial_scope.organisation_id = scope.organisationId
overview.financial_scope.mode = credit.collection.stripe_mode === 'live' ? 'live' : 'sandbox'
overview.sections.funding = { state: 'confirmed', message: 'Organisation funding options.', data: {
  capabilities: credit.capabilities, collection: credit.collection, funding_policy: credit.funding_policy,
  automatic_top_up: credit.automatic_top_up, conversion: credit.conversion,
} }
const responses: Record<string, unknown> = {
  '/api/v1/billing-platform/billing/capability': { canManageBilling: authority === 'org-admin',
    canReadTeamUsage: authority === 'team-admin', canReadStatement: authority === 'org-admin', scope },
  '/api/v1/billing-platform/billing/credits': billingCreditsV1ConformanceFixture,
  '/api/v1/billing-platform/billing/recurring-addons': addons,
  '/api/v1/billing-platform/billing/statement': statement,
  '/api/v1/billing-platform/billing/overview': overview,
}
const client = {
  get: async (path: string) => {
    const response = responses[new URL(path, 'https://fixture.invalid').pathname]
    if (response) return response
    throw new Error(`Unexpected billing fixture request: ${path}`)
  },
  post: async (path: string) => {
    throw new Error(`Unexpected billing action in the purchases fixture: ${path}`)
  },
} as unknown as ApiClient
const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } })
queries.setQueryData(billingCapabilityKey(null), responses['/api/v1/billing-platform/billing/capability'])

await initializeLocalization()

createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={queries}>
    <ApiClientProvider client={client}>
      <MemoryRouter>
        <main className="mx-auto grid max-w-5xl gap-10 px-4 py-8 sm:px-6" data-shell={shell}>
          <h1 className="text-2xl font-semibold">Credits and billing</h1>
          <UoaOrganisationBillingOverview />
          <h2 className="text-xl font-semibold">Credits run out in a conversation</h2>
          <BillingRecoveryNotice />
        </main>
      </MemoryRouter>
    </ApiClientProvider>
  </QueryClientProvider>,
)
