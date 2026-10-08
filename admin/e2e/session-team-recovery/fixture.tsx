import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query'
import { createRoot } from 'react-dom/client'
import { useApiClient } from '../../src/providers/ApiClientProvider'
import { ApiClientProvider } from '../../src/providers/ApiClientProvider'
import { AuthSessionProvider, useAuthSession } from '../../src/providers/AuthSessionProvider'
import { useTeamContentContext } from '../../src/providers/useTeamContentContext'
import '../../src/styles.css'

const tab = new URLSearchParams(window.location.search).get('tab') ?? 'a'
const TeamState = () => {
  const { me, sessionState, switchUoaTeam } = useAuthSession()
  const client = useApiClient()
  const content = useTeamContentContext()
  const data = useQuery({
    enabled: sessionState === 'authenticated' && Boolean(content.key),
    queryKey: ['team-data', tab],
    queryFn: () => client.get<{ team: string }>(`/api/team-data?tab=${tab}`),
    retry: false,
  })
  return <main className="mx-auto max-w-lg p-8 text-[color:var(--tx)]">
    <h1>Selected team</h1>
    <p data-testid="session-state">{sessionState}</p>
    <p data-testid="team-name">{me?.context.teamId ?? 'No verified team'}</p>
    <p data-testid="team-data">{data.data?.team ?? 'No team data'}</p>
    <button type="button" onClick={() => void switchUoaTeam({ organizationId: 'uoa-org', teamId: 'uoa-kilo' })}>
      Switch to KiloMayo
    </button>
  </main>
}

createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <AuthSessionProvider><ApiClientProvider><TeamState /></ApiClientProvider></AuthSessionProvider>
  </QueryClientProvider>,
)
