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
  },
  connected_service_usage: {
    ...billingStatementV2ConformanceFixture.connected_service_usage,
    statement_product: 'nessie',
  },
}
const client = {
  get: async (path: string) => {
    if (path === '/api/billing/statement') return statement
    if (path === '/api/billing/capability') {
      return { canManageBilling: true, canReadStatement: true, scope }
    }
    throw new Error(`Unexpected billing fixture request: ${path}`)
  },
} as ApiClient
const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } })
queries.setQueryData(billingCapabilityKey(null), {
  canManageBilling: true,
  canReadStatement: true,
  scope,
})
queries.setQueryData(billingStatementKey(scope), statement)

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
