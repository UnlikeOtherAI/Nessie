import { ApiClientProvider, createApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createRoot } from 'react-dom/client'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { SiteAgentEmbedPage } from '../../src/pages/SiteAgentEmbedPage'
import {AuthSessionContext,type AuthSessionContextValue} from '../../src/providers/auth-session-context'
import { initializeLocalization } from '../../src/i18n/i18n'

Object.assign(window,{__mountedFrameId:crypto.randomUUID()})
await initializeLocalization()
const router=createMemoryRouter([{path:'/site-agent/embed/:publicId',element:<SiteAgentEmbedPage />}],
  {initialEntries:[location.pathname+location.search]})
const session={me:null,sessionState:'unauthenticated',redeemLoginCode:async()=>{
  throw new Error('A product visitor must never enter Nessie sign-in')
}} as unknown as AuthSessionContextValue
createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false}}})}>
    <ApiClientProvider client={createApiClient({baseUrl:location.origin,token:null})}>
      <AuthSessionContext.Provider value={session}><RouterProvider router={router} /></AuthSessionContext.Provider>
    </ApiClientProvider>
  </QueryClientProvider>,
)
