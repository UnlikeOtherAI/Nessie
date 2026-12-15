import type { SiteAgentHostHandle } from '@nessie/site-agent-browser'
import { useCallback, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useLocation } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useApiClient } from './ApiClientProvider'
import { useAuthSession } from './AuthSessionProvider'
import { issueSiteAgentSessionHandoff } from '../facades/site-agents/embed'
import { useSiteAgentPilot } from '../facades/site-agents/chat'
import { getBaseUrl } from '../lib/api-client'
import { isCurrentTeamContent } from '../lib/team-content-context'
import { useViewport } from '../hooks/useViewport'
import { useHelpRailMode, useHelpRailPreference } from '../hooks/useHelpRailPreference'
import { usePhoneNavigation } from '../navigation/PhoneNavigationContext'
import { isPrivateFinanceSiteAgentRoute, siteAgentObservationRoots, siteAgentOffersRoute, siteAgentPageAddress,
  siteAgentPageTitle, siteAgentRouteTemplate } from '../navigation/site-agent-route'
import { nativeChromeOverlayOwner } from '../navigation/full-bleed-layers'
import { useTabParam } from '../navigation/useTabParam'
import { SiteAgentDrawerContext, type SiteAgentMode, type SiteAgentRail } from './site-agent-context'
import { createSiteAgentRailStore } from './site-agent-rail-store'
import { useTeamContentContext } from './useTeamContentContext'
import { prepareSiteAgentPageAction } from './site-agent-presentation'
import { useSiteAgentHostSdk } from './useSiteAgentHostSdk'
import { nativeInterfaceOwnsForeground } from '../navigation/native-interface-foreground'

const MODES = ['help', 'chat', 'page'] as const

/** Nessie consumes the same public host SDK as a third-party application. It holds no model/chat state. */
export const SiteAgentHostProvider = ({ children }: { children: ReactNode }) => {
  const { t } = useTranslation('common')
  const financeTitle = t('screenRoots.finance')
  const auth = useAuthSession()
  const api = useApiClient()
  const session = useRef({ auth, api })
  session.current = { auth, api }
  const pilot = useSiteAgentPilot()
  const content = useTeamContentContext()
  const config = pilot.data as typeof pilot.data & { installationPublicId?: string; apiOrigin?: string }
  const location = useLocation()
  // A route outside the allowlist is never offered: no doorway, no rail, and
  // (below) no page roots for the frame, whose references the route change
  // retires. The frame stays loaded and the person's rail choice is untouched,
  // so leaving the page brings back the conversation it held.
  const offered = siteAgentOffersRoute(location.pathname)
  const enabled = content.key !== null && offered
  const admitted = content.key !== null && config?.enabled === true && Boolean(config.installationPublicId)
  // The SDK is wanted by an admitted team only, and arrives after admission.
  const host = useSiteAgentHostSdk(admitted)
  const sdk = host.sdk
  const navigation = usePhoneNavigation()
  const wide = useViewport().atLeast.lg
  const [routeMode, selectMode] = useTabParam('assistant', MODES, 'page')
  const [initialMode] = useState(routeMode)
  const { mode, setMode: rememberMode } = useHelpRailMode(initialMode, location.pathname)
  const [chatOpen, setChatOpen] = useState(false)
  const [overlayRequest, setOverlayRequest] = useState<{ owner: symbol | null } | null>(null)
  const [actionHidden, setActionHidden] = useState(false)
  const setMode = useCallback((next: SiteAgentMode) => {
    rememberMode(next)
    selectMode(next)
    setActionHidden(false)
    if (next === 'chat') setChatOpen(true)
  }, [rememberMode, selectMode])
  const pageAddress = siteAgentPageAddress({ ...location, origin: window.location.origin })
  const { open: fallbackOpen, setOpen: setFallbackOpen } = useHelpRailPreference()
  const [mount] = useState(() => {
    const element = document.createElement('div')
    element.className = 'flex min-h-0 flex-1 flex-col'
    element.setAttribute('data-nessie-site-agent-ignore', '')
    return element
  })
  const handle = useRef<SiteAgentHostHandle | null>(null)
  const [store] = useState(createSiteAgentRailStore)
  const latest = useRef({ location, navigation, wide, setMode, setFallbackOpen, fallbackOpen, chatOpen, financeTitle })
  latest.current = { location, navigation, wide, setMode, setFallbackOpen, fallbackOpen, chatOpen, financeTitle }
  const currentRail = useCallback(() => store.rail(latest.current.location.pathname), [store])
  const show = useCallback((next: SiteAgentMode) => {
    setOverlayRequest({ owner: nativeChromeOverlayOwner() })
    latest.current.setMode(next)
    const rail = currentRail()
    if (rail) rail.show()
    else latest.current.setFallbackOpen(true)
  }, [currentRail])
  // The frame (and the session handoff its load asks for) waits until Chat is
  // on screen: an open rail showing Help, or the doorway alone, costs nothing.
  // Hiding Chat again only records it — the loaded frame stays alive — and a
  // host created later (a team switch) starts open only while Chat is showing.
  const chatVisible = useRef(false)
  const setChatVisible = useCallback((visible: boolean) => {
    chatVisible.current = visible
    if (visible) handle.current?.open()
  }, [])
  const registerRail = useCallback((id: string, rail: SiteAgentRail) => store.registerRail(id, rail), [store])
  useLayoutEffect(() => {
    if (!sdk || !admitted || !config?.installationPublicId) return
    const observationPathname = () => isPrivateFinanceSiteAgentRoute(window.location.pathname)
      ? window.location.pathname : latest.current.location.pathname
    mount.setAttribute('data-nessie-expected-team-scope', content.key!)
    const current = sdk.loadSiteAgentHost({ installationId: config.installationPublicId,
      apiOrigin: config.apiOrigin || getBaseUrl() || window.location.origin,
      sessionHandoff: async () => {
        if (!isCurrentTeamContent(content)) throw new Error('context_retired')
        const slot = session.current.auth.readCurrentAccountSlot()
        const token = await issueSiteAgentSessionHandoff(session.current.api, {
          installationId: config.installationPublicId!, hostOrigin: window.location.origin,
        }, slot)
        if (!isCurrentTeamContent(content)) throw new Error('context_retired')
        return token
      },
      mount, launcher: false, open: chatVisible.current,
      routeTemplate: () => nativeInterfaceOwnsForeground() ? null
        : siteAgentRouteTemplate(observationPathname()),
      pageTitle: () => siteAgentPageTitle(observationPathname(), latest.current.financeTitle),
      pageAddress: () => siteAgentPageAddress(window.location),
      roots: () => !nativeInterfaceOwnsForeground() && isCurrentTeamContent(content)
        && siteAgentOffersRoute(latest.current.location.pathname)
        ? siteAgentObservationRoots(observationPathname(), sdk.siteAgentHostRoots(document)) : [],
      showHelp: mode => nativeInterfaceOwnsForeground() ? false : show(mode),
      back: () => nativeInterfaceOwnsForeground() ? false
        : latest.current.navigation?.performBackExcludingOwner('overlay:site-agent-global-rail'),
      onState: (state) => {
        if (state !== 'closed') return
        setChatOpen(false)
        setActionHidden(false)
        const rail = currentRail()
        if (rail) rail.close()
        else latest.current.setFallbackOpen(false)
      },
      beforeAction: () => prepareSiteAgentPageAction({ rail: currentRail(), wide: latest.current.wide,
        fallbackOpen: latest.current.fallbackOpen, chatOpen: latest.current.chatOpen,
        closeFallback: () => latest.current.setFallbackOpen(false),
        hideChat: () => setActionHidden(true) }),
    })
    handle.current = current
    const unpublish = sdk.publishSiteAgentHost(document, current)
    const dispose = () => { unpublish(); current.dispose(); if (handle.current === current) handle.current = null }
    // Entitlement retirement precedes React's new-team commit and every delayed host action.
    content.signal.addEventListener('abort', dispose, { once: true })
    if (content.signal.aborted) dispose()
    return () => { content.signal.removeEventListener('abort', dispose); dispose() }
  }, [admitted, config?.apiOrigin, config?.installationPublicId, content, currentRail, mount, sdk, show])
  useLayoutEffect(() => { handle.current?.notifyRoute() }, [pageAddress])
  const suspend = useCallback(() => {
    // Dismissal belongs to the host even when admission has not created an SDK handle.
    setChatOpen(false)
    setActionHidden(false)
    setOverlayRequest(null)
    handle.current?.close()
  }, [])
  const closeFallback = useCallback(() => setFallbackOpen(false), [setFallbackOpen])
  const { refetch: refetchPilot } = pilot
  const retryPilot = useCallback(() => { void refetchPilot() }, [refetchPilot])
  const value = useMemo(() => ({
    enabled, mode, setMode, show, fallbackOpen, closeFallback,
    registerRail, mount, suspend, setChatVisible, chatOpen, actionHidden, overlayRequest, globalRail: true,
    railStore: store,
    // Admission, then the SDK: Chat shows one wait until both have arrived, and Retry asks for whichever failed.
    connection: !admitted ? { loading: pilot.isFetching, retry: retryPilot }
      : sdk ? undefined : { loading: !host.failed, retry: host.retry },
  }), [
    actionHidden, admitted, chatOpen, closeFallback, enabled, fallbackOpen, host.failed, host.retry,
    mode, mount, overlayRequest, pilot.isFetching, registerRail, retryPilot, sdk, setChatVisible,
    setMode, show, store, suspend,
  ])
  return <SiteAgentDrawerContext.Provider value={value}>
    {children}
  </SiteAgentDrawerContext.Provider>
}
