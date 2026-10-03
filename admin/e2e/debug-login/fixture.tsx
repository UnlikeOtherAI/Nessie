import { createRoot } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { BrowserRouter } from 'react-router-dom'
import { initializeLocalization } from '../../src/i18n/i18n'
import '../../src/styles.css'
import { AuthSessionProvider } from '../../src/providers/AuthSessionProvider'
import { useAuthSession } from '../../src/providers/auth-session-context'
import { SessionDebugCode } from '../../src/components/shared/SessionDebugCode'
import { LoginSessionImportButton } from '../../src/components/shared/LoginSessionImportButton'

const Controls = () => {
  const { me, sessionState, switchAccount } = useAuthSession()
  return <main className="p-8"><h1>{sessionState === 'authenticated' ? 'Signed in' : 'Sign in'}</h1>
    {me ? <><p>{me.session.sessionId}</p><button onClick={() => { void switchAccount('fedcba9876543210') }}>Switch account</button><SessionDebugCode /></> : <LoginSessionImportButton />}
  </main>
}
await initializeLocalization()
createRoot(document.getElementById('root')!).render(<QueryClientProvider client={new QueryClient()}>
  <BrowserRouter><AuthSessionProvider><Controls /></AuthSessionProvider></BrowserRouter>
</QueryClientProvider>)
