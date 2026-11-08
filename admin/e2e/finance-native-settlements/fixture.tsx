import { createRoot } from 'react-dom/client'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { FinanceNativeSettlementInventory, FinanceNativeSettlementPage, FinanceNativeSettlementProvider,
  type SettlementSelectors } from '../../src/components/features/finance/native-settlements'
import { Dialog } from '../../src/components/shared/Dialog'
import { AuthSessionContext, type AuthSessionContextValue } from '../../src/providers/auth-session-context'
import { activateTeamContent, retireTeamContent } from '../../src/lib/team-content-context'
import { initializeLocalization } from '../../src/i18n/i18n'
import i18n from '../../src/i18n/i18n'
import copy from '../../src/i18n/locales/en-GB/financeNativeSettlements.json'
import { NavigationFixtureFrame } from '../support/NavigationFixtureFrame'
import { makeSettlementFixture, SID } from './data'
import '../../src/styles.css'

if (!import.meta.env.DEV || import.meta.env.VITE_FINANCE_NATIVE_SETTLEMENTS_FIXTURE !== '1'
  || !['localhost', '127.0.0.1'].includes(location.hostname))
  throw Error('The synthetic settlement fixture requires an explicit local development flag.')
const params = new URLSearchParams(location.search)
const f = makeSettlementFixture(params.get('mode') ?? 'ready')
const selectors: SettlementSelectors = {
  clientPicker: props => <Dialog open title="Synthetic CRM choice" onClose={props.onClose}>
    <button type="button" className="admin-button admin-button-primary min-h-11" onClick={() =>
      props.onSelect({ reference: f.debtor, label: 'Synthetic original debtor' })}>Use synthetic debtor</button>
  </Dialog>,
  evidencePicker: props => <Dialog open title="Synthetic observed evidence" onClose={props.onClose}>
    <div className="grid gap-3">{(['receipt', 'refund'] as const).map(kind => <button key={kind} type="button"
      className="admin-button admin-button-primary min-h-11" onClick={() => props.onSelect({
        label: kind === 'receipt' ? 'Synthetic new receipt evidence' : 'Synthetic observed refund evidence',
        evidence: { ...f.settlement.evidence, sourceKey: SID(kind === 'receipt' ? 11 : 12),
          reference: kind === 'receipt' ? 'Synthetic new receipt evidence' : 'Synthetic observed refund evidence',
          attachmentId: f.state.mode === 'attachment' ? SID(66) : null },
      })}>Use synthetic {kind} evidence</button>)}</div>
  </Dialog>,
}
const router = createMemoryRouter([{ element: <NavigationFixtureFrame />, children: [
  { path: '/finance', element: <FinanceNativeSettlementInventory /> },
  { path: '/finance/live/settlements', element: <FinanceNativeSettlementInventory /> },
  { path: '/finance/live/settlements/:settlementId', element: <FinanceNativeSettlementPage /> },
  { path: '/finance/live/invoices/:documentId', element: <p>Synthetic invoice doorway</p> },
  { path: '/synthetic-credit', element: <FinanceNativeSettlementPage source={{ kind: 'credit', creditId: f.credit.id }} /> },
] }], { initialEntries: [params.get('page') === 'credit' ? '/synthetic-credit' : params.get('page') === 'detail'
  ? '/finance/live/settlements/' + f.settlement.id : '/finance/live/settlements'] })
activateTeamContent({ apiOrigin: location.origin, userId: f.me.user.id,
  organizationId: f.me.context.organizationId, teamId: f.me.context.teamId })
Object.assign(window, { __financeNativeSettlementsFixture: { ...f, router, retire: retireTeamContent } })
const queries = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
const unavailableClient = { get: async () => { throw Error('No auxiliary API in the synthetic fixture') } } as unknown as ApiClient
await initializeLocalization(); await i18n.changeLanguage('en-GB')
i18n.addResourceBundle('en-GB', 'financeNativeSettlements', copy, true, true)
createRoot(document.getElementById('root')!).render(<QueryClientProvider client={queries}>
  <AuthSessionContext.Provider value={{ me: f.me } as AuthSessionContextValue}>
    <ApiClientProvider client={unavailableClient}>
      <FinanceNativeSettlementProvider adapter={f.adapter} selectors={selectors}>
        <RouterProvider router={router} />
      </FinanceNativeSettlementProvider>
    </ApiClientProvider>
  </AuthSessionContext.Provider>
</QueryClientProvider>)
