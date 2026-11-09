import { RouterProvider } from 'react-router-dom'
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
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
import { AppearancePending } from '../layouts/AppearancePending'
import { teamArchiveReceiptBasename } from '../lib/team-archive'

// DesktopWindowFrame wraps the router rather than a layout: on the frameless
// Windows and Linux shells the window controls and the resize border have to
// exist on the sign-in screen too, and every route the shell can land on. It
// renders `children` untouched on macOS and on the web.
type TeamOpeningRenderer = { renderTeamOpening: (message: string) => ReactNode }

type AppRouter = ReturnType<typeof createAppRouter>
type RouterSlot = { current: AppRouter | null }

/**
 * The session starts beside the host lookup, not after it. Only the router
 * needs the address's tenant (its basename is the team path), so
 * `AuthSessionProvider` mounts first and its startup `/api/auth/me` — or its
 * snapshot paint, or its renewal — runs in parallel with `/api/hosts/resolve`.
 * An incoming handoff consumed before the router exists cleans the address
 * with `history.replaceState`; the router, created afterwards, reads it clean.
 */
export const AppProvider = ({ renderTeamOpening }: TeamOpeningRenderer) => {
  const router = useRef<AppRouter | null>(null)
  const consumeTenantHandoff = useCallback(async (path: string): Promise<void> => {
    if (router.current) {
      await router.current.navigate(appRoutePath(path), { replace: true })
      return
    }
    window.history.replaceState(window.history.state, '', path)
  }, [])
  return (
    <ShellEnvironmentProvider>
      <QueryProvider>
        <AuthSessionProvider onHandoffConsumed={consumeTenantHandoff}>
          <TenantRouterBootstrap renderTeamOpening={renderTeamOpening} router={router} />
        </AuthSessionProvider>
      </QueryProvider>
    </ShellEnvironmentProvider>
  )
}

const TenantRouterBootstrap = ({ renderTeamOpening, router }: TeamOpeningRenderer & { router: RouterSlot }) => {
  const { t } = useTranslation('shell')
  const host = useTenantHost()
  const [expired, setExpired] = useState(false)
  useEffect(() => {
    if (!host.isLoading) return
    const timer = window.setTimeout(() => setExpired(true), 30_000)
    return () => window.clearTimeout(timer)
  }, [host.isLoading])
  const receiptBasename = teamArchiveReceiptBasename(window.location.pathname)
  if (receiptBasename !== null) return <RoutedProviders basename={receiptBasename}
    entryOrigin={null} routerSlot={router} />
  if (host.isError || (host.isLoading && expired)) {
    return <TenantRoutingUnavailable retry={() => window.location.reload()} />
  }
  if (host.isLoading) return renderTeamOpening(t('tenantPortal.openingTeam'))
  const segment = host.data?.kind === 'organisation' && !isNativeShell()
    ? teamPathSegment(window.location.pathname) : null
  return <RoutedProviders basename={segment ? `/${segment}` : '/'} entryOrigin={host.data?.signInOrigin ?? null}
    routerSlot={router} />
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

const RoutedProviders = ({ basename, entryOrigin, routerSlot }: {
  basename: string; entryOrigin: string | null; routerSlot: RouterSlot
}) => {
  const [router] = useState(() => {
    configureTeamPath(basename, entryOrigin)
    return createAppRouter(basename)
  })
  useEffect(() => {
    routerSlot.current = router
    return () => { if (routerSlot.current === router) routerSlot.current = null }
  }, [router, routerSlot])
  useEffect(() => {
    if ('serviceWorker' in navigator) void registerServiceWorker().catch(() => undefined)
  }, [])
  return (
        <ExternalAuthProvider>
          <ApiClientProvider>
            <ThemeProvider renderPending={(state) => <AppearancePending {...state} />}>
              <LocalizationProvider pending={<AppearancePending />}>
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
  )
}
