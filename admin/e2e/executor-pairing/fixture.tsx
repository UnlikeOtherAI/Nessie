import { ApiClientProvider, createApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createRoot } from 'react-dom/client'
import { useState } from 'react'
import { BrowserRouter } from 'react-router-dom'
import { AddComputer } from '../../src/components/features/executors/home/AddComputer'
import { useComputersShell } from '../../src/components/features/executors/home/useComputersShell'
import { initializeLocalization } from '../../src/i18n/i18n'
import { LocalBackProvider } from '../../src/navigation/LocalBackContext'
import { AuthSessionContext } from '../../src/providers/auth-session-context'
import '../../src/styles.css'

/**
 * The wired Add a computer dialog — the one Admin › Computers opens — over the
 * API answers the runner gives it. Only the network and, for Nessie Desktop,
 * the native companion are stand-ins; every hook and step is the product's.
 */
const client = createApiClient({ baseUrl: '', token: 'pairing-fixture' })
const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } })
const session = {
  me: {
    auth: { providerType: 'local-bootstrap' },
    context: { organizationId: '22222222-2222-4222-8222-222222222222', teamId: '55555555-5555-4555-8555-555555555555' },
    memberships: [],
    user: { id: '66666666-6666-4666-8666-666666666666', roleIds: ['member'] },
  },
  token: 'pairing-fixture',
} as never

const Fixture = () => {
  const [open, setOpen] = useState(false)
  const [finished, setFinished] = useState<string | null>(null)
  const shell = useComputersShell()
  return (
    <main className="min-h-screen bg-[color:var(--bg)] p-8 text-[color:var(--tx)]">
      <h1>Computers</h1>
      <button className="admin-button admin-button-primary" onClick={() => setOpen(true)} type="button">Add a computer</button>
      {finished ? <p>{finished}</p> : null}
      <AddComputer
        manifest={{}}
        nessieAddress="https://api.nessie.works"
        onClose={() => setOpen(false)}
        onFinished={(executorId, destination) => {
          setOpen(false)
          setFinished(`Opened ${executorId} on ${destination}`)
        }}
        open={open}
        shell={shell}
        teamName="Product"
      />
    </main>
  )
}

const root = document.querySelector('#root')
if (!(root instanceof HTMLElement)) throw new Error('Executor pairing fixture root is missing.')
void initializeLocalization().then(() => {
  createRoot(root).render(
    <QueryClientProvider client={queries}>
      <ApiClientProvider client={client}>
        <AuthSessionContext.Provider value={session}>
          <BrowserRouter><LocalBackProvider><Fixture /></LocalBackProvider></BrowserRouter>
        </AuthSessionContext.Provider>
      </ApiClientProvider>
    </QueryClientProvider>,
  )
})
