import { RouterProvider } from 'react-router-dom'
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { TenantHostGate } from '../layouts/tenant/TenantHostGate'
import { DesktopWindowFrame } from '../layouts/DesktopWindowFrame'
import { createAppRouter } from '../router'
import { useTenantHost } from '../facades/team/tenant-host'
import { appRoutePath, configureTeamPath, teamPathSegment } from '../lib/team-path'
import { isNativeShell } from '../lib/tenant-navigation'
import { registerServiceWorker } from '../lib/web-push'
import { ApiClientProvider } from './ApiClientProvider'
import { AuthSessionProvider } from './AuthSessionProvider'
import { ExternalAuthProvider } from './ExternalAuthProvider'
import { FontScaleProvider } from './FontScaleProvider'
import { FocusModeProvider } from './FocusModeProvider'
import { LocalizationProvider } from './LocalizationProvider'
import { QueryProvider } from './QueryProvider'
import { ShellEnvironmentProvider } from './ShellEnvironmentProvider'
import { ThemeProvider } from './ThemeProvider'

// DesktopWindowFrame wraps the router rather than a layout: on the frameless
// Windows and Linux shells the window controls and the resize border have to
// exist on the sign-in screen too, and every route the shell can land on. It
// renders `children` untouched on macOS and on the web.
type TeamOpeningRenderer = { renderTeamOpening: (message: string) => ReactNode }

export const AppProvider = ({ renderTeamOpening }: TeamOpeningRenderer) => (
  <ShellEnvironmentProvider>
    <QueryProvider>
      <TenantRouterBootstrap renderTeamOpening={renderTeamOpening} />
    </QueryProvider>
  </ShellEnvironmentProvider>
)

const TenantRouterBootstrap = ({ renderTeamOpening }: TeamOpeningRenderer) => {
  const { t } = useTranslation('shell')
  const host = useTenantHost()
  const [expired, setExpired] = useState(false)
  useEffect(() => {
    if (!host.isLoading) return
    const timer = window.setTimeout(() => setExpired(true), 30_000)
    return () => window.clearTimeout(timer)
  }, [host.isLoading])
  if (host.isError || (host.isLoading && expired)) {
    return <TenantRoutingUnavailable retry={() => window.location.reload()} />
  }
  if (host.isLoading) return renderTeamOpening(t('tenantPortal.openingTeam'))
  const segment = host.data?.kind === 'organisation' && !isNativeShell()
    ? teamPathSegment(window.location.pathname) : null
  return <RoutedProviders basename={segment ? `/${segment}` : '/'} entryOrigin={host.data?.signInOrigin ?? null} />
}

const TenantRoutingUnavailable = ({ retry }: { retry: () => void }) => {
  const { t } = useTranslation('shell')
  const { t: common } = useTranslation('common')
  return (
  <main className="flex min-h-screen items-center justify-center p-6">
    <div role="alert">{common('forms.accessUnavailable')}{' '}
      <button className="underline" onClick={retry} type="button">{t('tenantPortal.tryAgain')}</button>
    </div>
  </main>
  )
}

const RoutedProviders = ({ basename, entryOrigin }: { basename: string; entryOrigin: string | null }) => {
  const [router] = useState(() => {
    configureTeamPath(basename, entryOrigin)
    return createAppRouter(basename)
  })
  useEffect(() => {
    if ('serviceWorker' in navigator) void registerServiceWorker().catch(() => undefined)
  }, [])
  const consumeTenantHandoff = useCallback((path: string): Promise<void> =>
    router.navigate(appRoutePath(path), { replace: true }), [router])
  return (
      <AuthSessionProvider onHandoffConsumed={consumeTenantHandoff}>
        <ExternalAuthProvider>
          <ApiClientProvider>
            <ThemeProvider>
              <LocalizationProvider>
                <FontScaleProvider>
                  <FocusModeProvider>
                    <DesktopWindowFrame>
                      <TenantHostGate>
                        <RouterProvider router={router} />
                      </TenantHostGate>
                    </DesktopWindowFrame>
                  </FocusModeProvider>
                </FontScaleProvider>
              </LocalizationProvider>
            </ThemeProvider>
          </ApiClientProvider>
        </ExternalAuthProvider>
      </AuthSessionProvider>
  )
}
