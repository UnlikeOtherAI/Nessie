import { createRoot } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { BrowserRouter } from 'react-router-dom'
import { initializeLocalization } from '../../src/i18n/i18n'
import '../../src/styles.css'
import { AuthSessionProvider } from '../../src/providers/AuthSessionProvider'
import { useAuthSession } from '../../src/providers/auth-session-context'
import { UserMenuTrigger } from '../../src/layouts/admin-shell/UserMenuTrigger'
import { TransientMenuProvider } from '../../src/layouts/admin-shell/TransientMenuContext'
import { ApiClientProvider } from '../../src/providers/ApiClientProvider'
import { FocusModeProvider } from '../../src/providers/FocusModeProvider'
import { ToastProvider } from '../../src/providers/ToastProvider'
import { ThemeProvider } from '../../src/providers/ThemeProvider'
import { FontScaleProvider } from '../../src/providers/FontScaleProvider'
import { LocalizationProvider } from '../../src/providers/LocalizationProvider'
import { LoginSessionImportButton } from '../../src/components/shared/LoginSessionImportButton'

const Controls = () => {
  const { me, sessionState, switchAccount } = useAuthSession()
  const rail = new URLSearchParams(location.search).has('rail')
  return <main className="p-8"><h1>{sessionState === 'authenticated' ? 'Signed in' : 'Sign in'}</h1>
    {me ? <><p>{me.session.sessionId}</p><button onClick={() => { void switchAccount('fedcba9876543210') }}>Switch account</button>
      <div className={rail ? 'fixed bottom-4 left-4' : undefined}>
        <UserMenuTrigger onLogout={() => undefined} placement={rail ? 'rail' : 'topbar'} />
      </div>
    </> : <LoginSessionImportButton />}
  </main>
}
await initializeLocalization()
createRoot(document.getElementById('root')!).render(<QueryClientProvider client={new QueryClient()}>
  <BrowserRouter><AuthSessionProvider><ApiClientProvider><ThemeProvider><LocalizationProvider><FontScaleProvider>
    <FocusModeProvider><ToastProvider><TransientMenuProvider>
      <Controls />
    </TransientMenuProvider></ToastProvider></FocusModeProvider>
  </FontScaleProvider></LocalizationProvider></ThemeProvider></ApiClientProvider></AuthSessionProvider></BrowserRouter>
</QueryClientProvider>)
