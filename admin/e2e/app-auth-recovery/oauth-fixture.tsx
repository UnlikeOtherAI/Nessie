import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { createRoot } from 'react-dom/client'

import { ConnectProgress } from '../../src/components/features/apps/ConnectProgress'
import { useAppConnectFlow } from '../../src/facades/apps/connect-hooks'
import '../../src/styles.css'

const authorizationUrl = 'https://provider.example.test/authorize?state=fixture-only'
const connectionId = '11111111-1111-4111-8111-111111111111'
let connected = false
const calls: string[] = []
const client = {
  get: async (path: string) => {
    calls.push(`GET ${path}`)
    if (path !== '/api/v1/integrations/apps/sentry-fixture') throw new Error(`Unexpected GET: ${path}`)
    return { connections: [{ id: connectionId, status: connected ? 'connected' : 'error' }] }
  },
  post: async (path: string) => {
    calls.push(`POST ${path}`)
    if (path !== `/api/v1/integrations/app-connections/${connectionId}/reconnect`) {
      throw new Error(`Unexpected POST: ${path}`)
    }
    return { authorizationUrl, connectionId, status: 'authorize' }
  },
} as unknown as ApiClient

declare global {
  interface Window { __oauthRecoveryFixture: { calls: string[]; grant: () => void } }
}
window.__oauthRecoveryFixture = {
  calls,
  grant: () => {
    connected = true
    window.dispatchEvent(new Event('focus'))
  },
}

const launcher = {
  // The embedded browser returns a handle, yet no usable sign-in window.
  open: () => ({ close: () => undefined, focus: () => undefined, isClosed: () => true }),
}
const Fixture = () => {
  const flow = useAppConnectFlow({ launcher, slug: 'sentry-fixture' })
  return <main className="mx-auto max-w-xl p-5 text-[color:var(--tx)]">
    <h1 className="mb-5 text-xl">App sign-in fixture</h1>
    <button onClick={() => flow.reconnect(connectionId)} type="button">Reconnect Sentry fixture</button>
    <ConnectProgress appName="Sentry fixture" onFollowAuthorization={flow.followAuthorizationLink}
      onReopenAuthorization={flow.reopenAuthorization} onRetry={flow.retry} state={flow.state} />
    {flow.state.phase === 'connected' ? <p role="status">Same account connected</p> : null}
  </main>
}

const root = document.querySelector('#root')
if (!(root instanceof HTMLElement)) throw new Error('App sign-in fixture root missing')
createRoot(root).render(<QueryClientProvider client={new QueryClient()}>
  <ApiClientProvider client={client}><Fixture /></ApiClientProvider>
</QueryClientProvider>)
