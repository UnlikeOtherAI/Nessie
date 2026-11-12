import { RouterProvider } from 'react-router-dom'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { TenantHostGate } from '../layouts/tenant/TenantHostGate'
import { EntryHold, EntryStageProvider, useEntryAddressIdentity } from '../layouts/entry/EntryStage'
import { TeamOpeningProvider } from '../layouts/admin-shell/TeamOpeningProvider'
import { EntryRefusal } from '../components/primitives/EntryCard'
import { readEntryIdentity } from '../lib/entry-identity-storage'
import { DesktopWindowFrame } from '../layouts/DesktopWindowFrame'
import { createAppRouter } from '../router'
import { useTenantHost } from '../facades/team/tenant-host'
import { appRoutePath, configureTeamPath, teamPathSegment } from '../lib/team-path'
import { isNativeShell } from '../lib/tenant-navigation'
import { registerServiceWorker } from '../lib/web-push'
import { ApiClientProvider } from './ApiClientProvider'
import { AuthSessionProvider, useAuthSession } from './AuthSessionProvider'
import { ExternalAuthProvider } from './ExternalAuthProvider'
import { FontScaleProvider } from './FontScaleProvider'
import { FocusModeProvider } from './FocusModeProvider'
import { LocalizationProvider } from './LocalizationProvider'
import { QueryProvider } from './QueryProvider'
import { ShellEnvironmentProvider } from './ShellEnvironmentProvider'
import { ThemeProvider } from './ThemeProvider'
import { AppearancePending } from '../layouts/AppearancePending'
import { teamArchiveReceiptBasename } from '../lib/team-archive'

// DesktopWindowFrame wraps everything the app draws, the entry stage included:
// on the frameless Windows and Linux shells the window controls, the drag area
// and the resize border have to exist on every screen the shell can show, and
// a wait is one of them. It renders `children` untouched on macOS and on the web.
type AppRouter = ReturnType<typeof createAppRouter>
type RouterSlot = { current: AppRouter | null }

/**
 * The session starts beside the host lookup, not after it. Only the router
 * needs the address's tenant (its basename is the team path), so
 * `AuthSessionProvider` mounts first and its startup `/api/auth/me` — or its
 * snapshot paint, or its renewal — runs in parallel with `/api/hosts/resolve`.
 * An incoming handoff consumed before the router exists cleans the address
 * with `history.replaceState`; the router, created afterwards, reads it clean.
 *
 * The entry stage sits above everything that can wait or remount: the host
 * lookup, the appearance boundary, the tenant gate and the shell all hold the
 * one waiting card it draws (layouts/entry/EntryStage.tsx).
 */
export const AppProvider = () => {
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
          <DesktopWindowFrame>
            <EntryStageProvider>
              <TenantRouterBootstrap router={router} />
            </EntryStageProvider>
          </DesktopWindowFrame>
        </AuthSessionProvider>
      </QueryProvider>
    </ShellEnvironmentProvider>
  )
}

const TenantRouterBootstrap = ({ router }: { router: RouterSlot }) => {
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
  if (host.isLoading) return <EntryHold />
  const segment = host.data?.kind === 'organisation' && !isNativeShell()
    ? teamPathSegment(window.location.pathname) : null
  return <RoutedProviders basename={segment ? `/${segment}` : '/'} entryOrigin={host.data?.signInOrigin ?? null}
    routerSlot={router} />
}

const TenantRoutingUnavailable = ({ retry }: { retry: () => void }) => {
  const { t } = useTranslation('shell')
  const { t: common } = useTranslation('common')
  return (
    <EntryRefusal message={common('forms.accessUnavailable')}>
      <button className="admin-button admin-button-secondary" onClick={retry} type="button">
        {t('tenantPortal.tryAgain')}
      </button>
    </EntryRefusal>
  )
}

/**
 * The name and picture this team address last opened with on this device, for
 * the wait before the session that proves them is restored. Shown only while a
 * sign-in is present or arriving; the tenant gate replaces it with the live
 * directory's answer (layouts/tenant/TenantHostGate.tsx).
 */
const RememberedEntryIdentity = ({ basename }: { basename: string }) => {
  const { data: host } = useTenantHost()
  const { incomingEntry, token } = useAuthSession()
  const teamPath = basename === '/' ? '' : basename
  const teamAddress = host?.kind === 'team' || (host?.kind === 'organisation' && teamPath !== '')
  const [remembered] = useState(() => (teamAddress
    ? readEntryIdentity({ origin: window.location.origin, teamPath }) : null))
  // An entry that was refused is no longer arriving, and names nothing.
  useEntryAddressIdentity(token || incomingEntry?.isPending() ? remembered : null)
  return null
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
            <RememberedEntryIdentity basename={basename} />
            {/* Above the appearance boundary: applying a switched session
                remounts everything beneath it, and the attempt that still has
                to land must outlive that (admin-shell/TeamOpeningProvider.tsx). */}
            <TeamOpeningProvider>
              <ThemeProvider renderPending={(state) => <AppearancePending {...state} />}>
                <LocalizationProvider pending={<AppearancePending />}>
                  <FontScaleProvider>
                    <FocusModeProvider>
                      <TenantHostGate>
                        <RouterProvider router={router} />
                      </TenantHostGate>
                    </FocusModeProvider>
                  </FontScaleProvider>
                </LocalizationProvider>
              </ThemeProvider>
            </TeamOpeningProvider>
          </ApiClientProvider>
        </ExternalAuthProvider>
  )
}
