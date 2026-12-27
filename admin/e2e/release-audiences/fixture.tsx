import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { NewsReader } from '../../src/components/features/announcements/NewsReader'
import { AuthSessionContext, type AuthSessionContextValue } from '../../src/providers/auth-session-context'
import { activateTeamContent } from '../../src/lib/team-content-context'
import { loadEnglishCatalogues } from '../support/english-catalogues'
import { installPublicRelease } from './public-release'
import '../../src/styles.css'

const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
const params = new URLSearchParams(location.search)
let allowed = params.has('operator')
const userId = 'reader'
const teamId = 'selected'
activateTeamContent({ apiOrigin: location.origin, userId, organizationId: 'org', teamId })
const auth = { me: { user: { id: userId }, context: { teamId } } } as unknown as AuthSessionContextValue
const client = {
  get: async (path: string) => {
    if (path.endsWith('/news')) return { articles: [], unreadCount: 0, notificationsMuted: false, internalNotes: allowed }
    if (!allowed || !path.includes('/internal-release-notes')) throw new Error('Unexpected private read')
    const more = path.endsWith('?before=first')
    const id = more ? 'second' : 'first'
    return {
      notes: [{ id, date: more ? '2026-12-20' : '2026-12-22', title: more ? 'Development setup' : 'Database maintenance',
        changes: [more ? 'Updated the development setup.' : 'Added an index for the weekly report.'] }],
      before: more ? null : id,
    }
  },
} as unknown as ApiClient
Object.assign(window, { revokeNotes: () => { allowed = false; return queryClient.invalidateQueries() } })
await Promise.all([loadEnglishCatalogues(), installPublicRelease(params.has('retry'))])
createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={queryClient}>
    <AuthSessionContext.Provider value={auth}>
      <ApiClientProvider client={client}>
        <MemoryRouter initialEntries={[params.has('operator') ? '/news' : '/news?tab=internal']}>
          <main className="flex h-dvh flex-col bg-[var(--main)] text-[var(--tx)]"><NewsReader routeTabs /></main>
        </MemoryRouter>
      </ApiClientProvider>
    </AuthSessionContext.Provider>
  </QueryClientProvider>,
)
