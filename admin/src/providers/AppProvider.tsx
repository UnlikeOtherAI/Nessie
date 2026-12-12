import { RouterProvider } from 'react-router-dom'
import { lazy, Suspense, useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { TenantHostGate } from '../layouts/tenant/TenantHostGate'
import { TenantRoutingUnavailable } from '../layouts/tenant/TenantRoutingUnavailable'
import { TeamOpeningProvider } from '../layouts/admin-shell/TeamOpeningProvider'
import { DesktopWindowFrame } from '../layouts/DesktopWindowFrame'
import { createAppRouter } from '../router'
import { useTenantHost } from '../facades/team/tenant-host'
import { appRoutePath, configureTeamPath, teamPathSegment } from '../lib/team-path'
import { isNativeShell } from '../lib/tenant-navigation'
import { registerServiceWorker } from '../lib/web-push'
import { applyInterfaceManifest } from '../lib/interface-app'
import { ApiClientProvider } from './ApiClientProvider'
import { AuthSessionProvider, useOptionalAuthSession } from './AuthSessionProvider'
import { EntryHold, EntryStageProvider } from './EntryStageProvider'
import { ExternalAuthProvider } from './ExternalAuthProvider'
import { FontScaleProvider } from './FontScaleProvider'
import { FocusModeProvider } from './FocusModeProvider'
import { LocalizationProvider } from './LocalizationProvider'
import { QueryProvider } from './QueryProvider'
import { ShellEnvironmentProvider } from './ShellEnvironmentProvider'
import { ThemeProvider } from './ThemeProvider'
import { AppearancePending } from '../layouts/AppearancePending'
import { teamArchiveReceiptBasename } from '../lib/team-archive'
import { isSharedDocumentLocation } from '../lib/shared-document-location'
import { browserProgramEntry } from '../lib/program-approval-team'
import { programHandoffLocation } from '../lib/program-handoff-location'

const ProgramAppHandoff = lazy(() =>
  import('../layouts/tenant/ProgramAppHandoff').then(module => ({ default: module.ProgramAppHandoff })))

/** The page a document's public link opens: never part of what a signed-in screen downloads. */
const SharedDocumentEntry = lazy(() =>
  import('../router-shared-document').then((module) => ({ default: module.SharedDocumentEntry })))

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
 * one waiting card it draws (EntryStageProvider.tsx).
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
  const handoff = !isNativeShell() && programHandoffLocation(window.location)
  if (handoff) return <Suspense fallback={null}><ProgramAppHandoff {...handoff} /></Suspense>
  if (isSharedDocumentLocation(window.location.pathname)) {
    return <Suspense fallback={null}><SharedDocumentEntry /></Suspense>
  }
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
  const session = useOptionalAuthSession()
  const [expired, setExpired] = useState(false)
  useEffect(() => {
    if (!host.isLoading) return
    const timer = window.setTimeout(() => setExpired(true), 30_000)
    return () => window.clearTimeout(timer)
  }, [host.isLoading])
  // The app's folder is the document's, in a native shell too: Nessie Family
  // loads the family address under `/app` (useTenantHost).
  const interfaceApp = host.data?.kind === null ? host.data.interfaceApp : undefined
  useEffect(() => {
    if (interfaceApp) applyInterfaceManifest(interfaceApp)
  }, [interfaceApp])
  const receiptBasename = teamArchiveReceiptBasename(window.location.pathname)
  if (receiptBasename !== null) return <RoutedProviders basename={receiptBasename}
    entryOrigin={null} routerSlot={router} />
  if (host.isError || (host.isLoading && expired)) {
    return <TenantRoutingUnavailable retry={async () => {
      if (session?.incomingEntry?.isPending()) {
        await Promise.all([session.incomingEntry.retry(), host.refetch()])
        setExpired(false)
      } else window.location.reload()
    }} />
  }
  // Nothing is known about the visitor yet, so the wait says nothing.
  if (host.isLoading) return <EntryHold wordless hasDeadline />
  const segment = host.data?.kind === 'organisation' && !isNativeShell()
    ? teamPathSegment(window.location.pathname) : null
  // The family address serves the app from a folder (`/app`): the website is
  // that host's root. The folder is the router's basename, as a team path is.
  return <RoutedProviders basename={interfaceApp?.basePath ?? (segment ? `/${segment}` : '/')}
    entryOrigin={host.data?.signInOrigin ?? null} interfaceFolder={Boolean(interfaceApp)} routerSlot={router} />
}

const RoutedProviders = ({ basename, entryOrigin, interfaceFolder = false, routerSlot }: {
  basename: string; entryOrigin: string | null; interfaceFolder?: boolean; routerSlot: RouterSlot
}) => {
  const [router] = useState(() => {
    configureTeamPath(basename, entryOrigin, { interfaceFolder })
    return createAppRouter(basename)
  })
  const session = useOptionalAuthSession()
  // Ordinary navigation keeps the same appearance subscription. The shared
  // program flow reads a workspace palette only on its admitted destination.
  const teamAppearance = useSyncExternalStore(router.subscribe, () => {
    const location = router.state.location
    const program = browserProgramEntry({ ...location, pathname: appRoutePath(location.pathname) })
    const selected = program?.team
    return !program || Boolean(selected && session?.me?.uoaTeams?.some(team =>
      team.active && team.organizationId === selected.organizationId && team.teamId === selected.teamId))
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
            {/* Above the appearance boundary: applying a switched session
                remounts everything beneath it, and the attempt that still has
                to land must outlive that (admin-shell/TeamOpeningProvider.tsx). */}
            <TeamOpeningProvider>
              <ThemeProvider teamAppearance={teamAppearance}
                renderPending={(state) => <AppearancePending {...state} />}>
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
