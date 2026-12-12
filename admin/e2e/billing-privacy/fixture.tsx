import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { billingStatementV2ConformanceFixture, type BillingStatementV2 } from '@unlikeotherai/billing-statement-protocol'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'

import { UoaBillingStatementPanel } from '../../src/components/features/billing/UoaBillingStatementPanel'
import { billingCapabilityKey, billingStatementKey } from '../../src/facades/billing/hooks'
import { initializeLocalization } from '../../src/i18n/i18n'
import '../../src/styles.css'

const scope = {
  organisationId: 'fixture-organisation',
  teamId: 'fixture-team',
  tokenVersion: 1,
  userId: 'fixture-user',
}
const statement: BillingStatementV2 = {
  ...billingStatementV2ConformanceFixture,
  product: {
    ...billingStatementV2ConformanceFixture.product,
    identifier: 'nessie',
    name: 'Nessie',
  },
  plan: {
    ...billingStatementV2ConformanceFixture.plan,
    display_name: 'Standard',
    monthly_subscription: {
      ...billingStatementV2ConformanceFixture.plan.monthly_subscription,
      charge_basis: 'per_seat',
      seat_policy: 'fixed',
      amount_role: 'per_seat_unit',
    },
  },
  actions: billingStatementV2ConformanceFixture.actions.map((action) => action.id === 'upgrade'
    ? {
      ...action,
      description: 'Change to an available plan.',
      enabled: true,
      disabled_reason: null,
    }
    : action),
}
const billingActionCalls: string[] = []
Object.assign(window, { __billingActionCalls: billingActionCalls })
const client = {
  get: async (path: string) => {
    if (new URL(path, 'https://fixture.invalid').pathname === '/api/v1/billing-platform/billing/statement') return statement
    if (path === '/api/v1/billing-platform/billing/capability') {
      return { canManageBilling: true, canReadTeamUsage: false, canReadStatement: true, scope }
    }
    throw new Error(`Unexpected billing fixture request: ${path}`)
  },
  post: async (path: string) => {
    billingActionCalls.push(path)
    throw new Error('Unexpected hosted action in the validation fixture')
  },
} as unknown as ApiClient
const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } })
queries.setQueryData(billingCapabilityKey(null), {
  canManageBilling: true,
  canReadTeamUsage: false, canReadStatement: true,
  scope,
})
queries.setQueryData(billingStatementKey(scope, 'en-GB'), statement)

await initializeLocalization()

createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={queries}>
    <ApiClientProvider client={client}>
      <MemoryRouter>
        <main className="mx-auto max-w-5xl px-6 py-8">
          <h1 className="text-2xl font-semibold">Customer statement</h1>
          <UoaBillingStatementPanel />
        </main>
      </MemoryRouter>
    </ApiClientProvider>
  </QueryClientProvider>,
)
