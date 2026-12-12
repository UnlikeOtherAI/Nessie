import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { createMemoryRouter, RouterProvider, useParams, useSearchParams } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { AuthSessionContext, type AuthSessionContextValue } from '../../src/providers/auth-session-context'
import { activateTeamContent, retireTeamContent } from '../../src/lib/team-content-context'
import i18n, { initializeLocalization } from '../../src/i18n/i18n'
import { FinanceNativeDocumentInventory, FinanceNativeDocumentPage } from
  '../../src/components/features/finance/native-documents'
import { nativeDocumentSnapshotFromParams } from '../../src/facades/finance-native-documents/model'
import { NativeDocumentKindSchema } from '../../src/facades/finance-native-documents/contracts'
import { NavigationFixtureFrame } from '../support/NavigationFixtureFrame'
import { makeNativeDocumentsFixture } from './data'
import '../../src/styles.css'

if (!import.meta.env.DEV || import.meta.env.VITE_FINANCE_NATIVE_DOCUMENTS_FIXTURE !== 'true'
  || !['localhost', '127.0.0.1'].includes(location.hostname))
  throw Error('The synthetic native document fixture requires an explicit local development flag.')
const params = new URLSearchParams(location.search)
const kind = NativeDocumentKindSchema.parse(params.get('kind') ?? 'invoice')
const data = makeNativeDocumentsFixture(params.get('mode') ?? 'ready', kind)
const queries = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } })
const Surface = () => {
  const route = useParams(); const [query] = useSearchParams()
  const currentKind = route.family === 'credits' ? 'credit' : 'invoice'
  const snapshot = nativeDocumentSnapshotFromParams(data.point.ledgerId, query)
  const filter = params.get('filter') === 'debtor' ? { basis: 'economic_debtor' as const, client: data.reference }
    : params.get('filter') === 'reviewed' ? { basis: 'reviewed_association' as const, client: data.reference } : null
  if (!route.documentId) return <FinanceNativeDocumentInventory reader={data.reader} kind={currentKind}
    snapshot={snapshot} filter={filter} />
  return <FinanceNativeDocumentPage reader={data.reader} kind={currentKind} documentId={route.documentId}
    snapshot={snapshot} artifacts={params.get('artifacts') === 'refused' ? { open: async () => {
      throw new Error('Synthetic authenticated artifact refusal') } } : undefined} />
}
const start = '/finance/live/' + (kind === 'credit' ? 'credits' : 'invoices')
  + (params.get('scene') === 'detail' ? '/' + data.document.id : '')
const router = createMemoryRouter([{ element: <NavigationFixtureFrame />, children: [
  { path: '/finance', element: <Surface /> },
  { path: '/finance/live/:family', element: <Surface /> },
  { path: '/finance/live/:family/:documentId', element: <Surface /> },
] }], { initialEntries: ['/finance', start], initialIndex: 1 })
activateTeamContent({ apiOrigin: location.origin, userId: data.me.user.id,
  organizationId: data.me.context.organizationId, teamId: data.me.context.teamId! })
const Fixture = () => {
  const [me, setMe] = useState<AuthSessionContextValue['me']>(data.me)
  Object.assign(window, { __financeNativeDocumentsFixture: { ...data, router,
    retire: retireTeamContent, signOut: () => {
      retireTeamContent()
      setMe(null)
    } } })
  return <QueryClientProvider client={queries}>
    <AuthSessionContext.Provider value={{ me, token: null,
      sessionState: me ? 'authenticated' : 'unauthenticated' } as AuthSessionContextValue}>
      <RouterProvider router={router} /></AuthSessionContext.Provider>
  </QueryClientProvider>
}
await initializeLocalization()
const catalogs = import.meta.glob('../../src/i18n/locales/*/financeNativeDocuments.json', { import: 'default' })
for (const [key, load] of Object.entries(catalogs)) {
  const language = key.split('/').at(-2)!
  i18n.addResourceBundle(language, 'financeNativeDocuments', await load())
}
await i18n.changeLanguage(params.get('lang') ?? 'en-GB')
createRoot(document.getElementById('root')!).render(<Fixture />)
