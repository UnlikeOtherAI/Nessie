import { loadSiteAgentHost, publishSiteAgentHost } from '@nessie/site-agent-browser'
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { useLocation } from 'react-router-dom'
import { useApiClient } from './ApiClientProvider'
import { useAuthSession } from './AuthSessionProvider'
import { issueSiteAgentSessionHandoff } from '../facades/site-agents/embed'
import { useSiteAgentPilot } from '../facades/site-agents/chat'
import { getBaseUrl } from '../lib/api-client'
import { isCurrentTeamContent } from '../lib/team-content-context'
import { siteAgentPageRoots } from '../lib/site-agent-page'
import { useViewport } from '../hooks/useViewport'
import { useHelpRailPreference } from '../hooks/useHelpRailPreference'
import { usePhoneNavigation } from '../navigation/PhoneNavigationContext'
import { siteAgentPageAddress, siteAgentRouteTemplate } from '../navigation/site-agent-route'
import { nativeChromeOverlayOwner } from '../navigation/full-bleed-layers'
import { useTabParam } from '../navigation/useTabParam'
import { SiteAgentDrawerContext, type SiteAgentMode, type SiteAgentRail } from './site-agent-context'
import { createSiteAgentRailStore } from './site-agent-rail-store'
import { useTeamContentContext } from './useTeamContentContext'
import { prepareSiteAgentPageAction } from './site-agent-presentation'

const MODES = ['help', 'chat'] as const

/** Nessie consumes the same public host SDK as a third-party application. It holds no model/chat state. */
export const SiteAgentHostProvider = ({ children }: { children: ReactNode }) => {
  const auth = useAuthSession()
  const api = useApiClient()
  const session = useRef({ auth, api })
  session.current = { auth, api }
  const pilot = useSiteAgentPilot()
  const content = useTeamContentContext()
  const config = pilot.data as typeof pilot.data & { installationPublicId?: string; apiOrigin?: string }
  const enabled = content.key !== null
  const admitted = enabled && config?.enabled === true && Boolean(config.installationPublicId)
  const location = useLocation()
  const navigation = usePhoneNavigation()
  const wide = useViewport().atLeast.lg
  const [rememberedMode, rememberMode] = useState<SiteAgentMode>('help')
  const [routeMode, selectMode, namedMode] = useTabParam('assistant', MODES, 'help')
  const mode = namedMode === null ? rememberedMode : routeMode
  useEffect(() => {
    if (namedMode === null && rememberedMode === 'chat') selectMode('chat')
  }, [namedMode, rememberedMode, selectMode])
  const [chatOpen, setChatOpen] = useState(false)
  const [overlayRequest, setOverlayRequest] = useState<{ owner: symbol | null } | null>(null)
  const [actionHidden, setActionHidden] = useState(false)
  const setMode = (next: SiteAgentMode) => {
    rememberMode(next)
    selectMode(next)
    setActionHidden(false)
    if (next === 'chat') setChatOpen(true)
  }
  const template = siteAgentRouteTemplate(location.pathname)
  const pageAddress = siteAgentPageAddress({ ...location, origin: window.location.origin })
  const { open: fallbackOpen, setOpen: setFallbackOpen } = useHelpRailPreference(`site-agent:${template ?? 'unavailable'}`)
  const [mount] = useState(() => {
    const element = document.createElement('div')
    element.className = 'flex min-h-0 flex-1 flex-col'
    element.setAttribute('data-nessie-site-agent-ignore', '')
    return element
  })
  const handle = useRef<ReturnType<typeof loadSiteAgentHost> | null>(null)
  const [store] = useState(createSiteAgentRailStore)
  const latest = useRef({ location, navigation, wide, setMode, setFallbackOpen, fallbackOpen, chatOpen })
  latest.current = { location, navigation, wide, setMode, setFallbackOpen, fallbackOpen, chatOpen }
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
    if (!admitted || !config?.installationPublicId) return
    mount.setAttribute('data-nessie-expected-team-scope', content.key!)
    const current = loadSiteAgentHost({ installationId: config.installationPublicId,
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
      routeTemplate: () => siteAgentRouteTemplate(latest.current.location.pathname),
      pageAddress: () => siteAgentPageAddress(window.location),
      roots: () => isCurrentTeamContent(content) ? siteAgentPageRoots(document) : [], showHelp: show,
      back: () => latest.current.navigation?.performBackExcludingOwner('overlay:site-agent-global-rail'),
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
    const unpublish = publishSiteAgentHost(document, current)
    const dispose = () => { unpublish(); current.dispose(); if (handle.current === current) handle.current = null }
    // Entitlement retirement precedes React's new-team commit and every delayed host action.
    content.signal.addEventListener('abort', dispose, { once: true })
    if (content.signal.aborted) dispose()
    return () => { content.signal.removeEventListener('abort', dispose); dispose() }
  }, [admitted, config?.apiOrigin, config?.installationPublicId, content, currentRail, mount, show])
  useLayoutEffect(() => { handle.current?.notifyRoute() }, [pageAddress])
  const suspend = () => {
    // Dismissal belongs to the host even when admission has not created an SDK handle.
    setChatOpen(false)
    setActionHidden(false)
    setOverlayRequest(null)
    handle.current?.close()
  }
  const value = { enabled, mode, setMode, show, fallbackOpen, closeFallback: () => setFallbackOpen(false),
    registerRail, mount, suspend, setChatVisible, chatOpen, actionHidden, overlayRequest, globalRail: true,
    railStore: store,
    connection: admitted ? undefined : { loading: pilot.isFetching, retry: () => { void pilot.refetch() } } }
  return <SiteAgentDrawerContext.Provider value={value}>
    {children}
  </SiteAgentDrawerContext.Provider>
}
