import { createRoot } from 'react-dom/client'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { parseProjectId, parseTeamId } from '@nessie/schemas'

import { AuthSessionProvider } from '../../src/providers/AuthSessionProvider'
import { ApiClientProvider } from '../../src/providers/ApiClientProvider'
import { FocusModeProvider } from '../../src/providers/FocusModeProvider'
import { IncomingCallProvider } from '../../src/providers/IncomingCallProvider'
import { useAuthSession } from '../../src/providers/AuthSessionProvider'
import { initializeLocalization } from '../../src/i18n/i18n'
import { makeMe } from '../live-entitlements/data'
import '../../src/styles.css'

const channelId = '55555555-5555-4555-8555-555555555555'
const anotherTeamId = parseTeamId('88888888-8888-4888-8888-888888888888')
const anotherProjectId = parseProjectId('99999999-9999-4999-8999-999999999999')
const SwitchTeam = () => {
  const { me, switchContext } = useAuthSession()
  return <>
    <output aria-label="Selected team">{me?.context.teamId ?? 'unavailable'}</output>
    <button onClick={() => {
      if (!me) return
      void switchContext({
        organizationId: me.context.organizationId,
        projectId: anotherProjectId,
        teamId: anotherTeamId,
      })
    }} type="button">Switch selected team</button>
  </>
}
const router = createMemoryRouter([{
  path: '*',
  element: <IncomingCallProvider><SwitchTeam /></IncomingCallProvider>,
}], { initialEntries: [`/channels/${channelId}`] })
const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } })

await initializeLocalization()
createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={queries}>
    <AuthSessionProvider>
      <ApiClientProvider>
        <FocusModeProvider><RouterProvider router={router} /></FocusModeProvider>
      </ApiClientProvider>
    </AuthSessionProvider>
  </QueryClientProvider>,
)
