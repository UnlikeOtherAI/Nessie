import { createRoot } from 'react-dom/client'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

import { AuthSessionProvider } from '../../src/providers/AuthSessionProvider'
import { ApiClientProvider } from '../../src/providers/ApiClientProvider'
import { FocusModeProvider } from '../../src/providers/FocusModeProvider'
import { IncomingCallProvider } from '../../src/providers/IncomingCallProvider'
import { initializeLocalization } from '../../src/i18n/i18n'
import '../../src/styles.css'

const channelId = '55555555-5555-4555-8555-555555555555'
const router = createMemoryRouter([{
  path: '*',
  element: <IncomingCallProvider><div /></IncomingCallProvider>,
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
