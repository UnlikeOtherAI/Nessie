import { ApiClientProvider, createApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Route, Routes } from 'react-router-dom'
import { AccountSignatureSettings } from '../../src/components/features/email-signatures/AccountSignatureSettings'
import { CompanySignaturePanel } from '../../src/components/features/email-signatures/CompanySignaturePanel'
import { ComposerSignature } from '../../src/components/features/email-signatures/ComposerSignature'
import { MySignatureDetails } from '../../src/components/features/email-signatures/MySignatureDetails'
import { PageBody, Section } from '../../src/components/shared/PageBody'
import { ScreenHeader } from '../../src/components/shared/ScreenHeader'
import { initializeLocalization } from '../../src/i18n/i18n'
import { activateTeamContent } from '../../src/lib/team-content-context'
import { LocalBackProvider } from '../../src/navigation/LocalBackContext'
import { AuthSessionContext } from '../../src/providers/auth-session-context'
import '../../src/styles.css'

// Every state is an API response supplied by the headless journey, never a
// parallel implementation of the signature surfaces.
const Signature = () => <div className="flex h-full flex-col">
  <ScreenHeader title="Email addresses — Company signature" />
  <PageBody><CompanySignaturePanel /></PageBody>
</div>
const Mailbox = () => <div className="flex h-full flex-col">
  <ScreenHeader title="info@acme.example" />
  <PageBody><Section title="Mail">
    <AccountSignatureSettings accountId="mailbox:12121212-1212-4121-8121-121212121212" address="info@acme.example" />
  </Section></PageBody>
</div>
const Mine = () => <div className="flex h-full flex-col">
  <ScreenHeader title="Your settings — Profile" />
  <PageBody><MySignatureDetails /></PageBody>
</div>
const Compose = () => <div className="flex h-full flex-col">
  <ScreenHeader title="New email" />
  <PageBody><ComposerSignature accountId="mailbox:12121212-1212-4121-8121-121212121212" address="info@acme.example" /></PageBody>
</div>
await initializeLocalization()
activateTeamContent({ apiOrigin: location.origin, userId: 'fixture-reader',
  organizationId: 'fixture-org', teamId: 'fixture-team' })
const uoa = new URL(location.href).searchParams.get('uoa') === '1'
const me = {
  user: { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    displayName: uoa ? null : 'Ada Lovelace', email: uoa ? null : 'ada@acme.example' },
  context: { organizationId: 'fixture-org', teamId: 'fixture-team' },
  auth: { providerType: uoa ? 'uoa' : 'local' },
}
const session = { token: 'email-signatures-fixture', me } as never
const client = createApiClient({ baseUrl: '', token: 'email-signatures-fixture' })
const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } })
const root = document.querySelector('#root')
if (!(root instanceof HTMLElement)) throw new Error('Email signatures fixture root is missing.')
createRoot(root).render(
  <QueryClientProvider client={queries}><AuthSessionContext.Provider value={session}><ApiClientProvider client={client}>
    <BrowserRouter><LocalBackProvider>
      <main className="min-h-dvh bg-[color:var(--main)] text-[color:var(--tx)]">
        <Routes>
          <Route path="/mailbox" element={<Mailbox />} />
          <Route path="/mine" element={<Mine />} />
          <Route path="/compose" element={<Compose />} />
          <Route path="*" element={<Signature />} />
        </Routes>
      </main>
    </LocalBackProvider></BrowserRouter>
  </ApiClientProvider></AuthSessionContext.Provider></QueryClientProvider>,
)
