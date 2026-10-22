import { loadSiteAgentHost } from '@nessie/site-agent-browser'
import { useCallback, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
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
  const enabled = config?.enabled === true && Boolean(config.installationPublicId) && content.key !== null
  const location = useLocation()
  const navigation = usePhoneNavigation()
  const wide = useViewport().atLeast.lg
  const [mode, setMode] = useTabParam('assistant', MODES, 'help')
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
  const latest = useRef({ location, navigation, wide, setMode, setFallbackOpen, fallbackOpen })
  latest.current = { location, navigation, wide, setMode, setFallbackOpen, fallbackOpen }
  const currentRail = useCallback(() => store.rail(latest.current.location.pathname), [store])
  const show = useCallback((next: SiteAgentMode) => {
    handle.current?.open()
    latest.current.setMode(next)
    const rail = currentRail()
    if (rail) rail.show()
    else latest.current.setFallbackOpen(true)
  }, [currentRail])
  const registerRail = useCallback((id: string, rail: SiteAgentRail) => {
    const dispose = store.registerRail(id, rail)
    if (rail.open) handle.current?.open()
    return dispose
  }, [store])
  useLayoutEffect(() => {
    if (!enabled || !config?.installationPublicId) return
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
      mount, launcher: false, open: true,
      routeTemplate: () => siteAgentRouteTemplate(latest.current.location.pathname),
      pageAddress: () => siteAgentPageAddress(window.location),
      roots: () => isCurrentTeamContent(content) ? siteAgentPageRoots(document) : [], showHelp: show,
      back: () => latest.current.navigation?.performBack(),
      onState: (state) => {
        if (state !== 'closed') return
        const rail = currentRail()
        if (rail) rail.close()
        else latest.current.setFallbackOpen(false)
      },
      beforeAction: () => prepareSiteAgentPageAction({ rail: currentRail(), wide: latest.current.wide,
        fallbackOpen: latest.current.fallbackOpen, closeFallback: () => latest.current.setFallbackOpen(false) }),
    })
    handle.current = current
    const dispose = () => { current.dispose(); if (handle.current === current) handle.current = null }
    // Entitlement retirement precedes React's new-team commit and every delayed host action.
    content.signal.addEventListener('abort', dispose, { once: true })
    if (content.signal.aborted) dispose()
    return () => { content.signal.removeEventListener('abort', dispose); dispose() }
  }, [config?.apiOrigin, config?.installationPublicId, content, currentRail, enabled, mount, show])
  useLayoutEffect(() => { handle.current?.notifyRoute() }, [pageAddress])
  const value = { enabled, mode, setMode, show, fallbackOpen, closeFallback: () => setFallbackOpen(false),
    registerRail, mount, suspend: () => handle.current?.close(), globalRail: true, railStore: store }
  return <SiteAgentDrawerContext.Provider value={value}>
    {children}
  </SiteAgentDrawerContext.Provider>
}
