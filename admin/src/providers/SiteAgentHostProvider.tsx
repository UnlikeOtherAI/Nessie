import { loadSiteAgentHost } from '@nessie/site-agent-browser'
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { useLocation } from 'react-router-dom'
import { useSiteAgentPilot } from '../facades/site-agents/chat'
import { getBaseUrl } from '../lib/api-client'
import { siteAgentPageRoots } from '../lib/site-agent-page'
import { useViewport } from '../hooks/useViewport'
import { usePhoneNavigation } from '../navigation/PhoneNavigationContext'
import { siteAgentRouteTemplate } from '../navigation/site-agent-route'
import { useTabParam } from '../navigation/useTabParam'
import { SiteAgentDrawerContext, type SiteAgentMode, type SiteAgentRail } from './site-agent-context'
import { createSiteAgentRailStore } from './site-agent-rail-store'

const MODES = ['help', 'chat'] as const

/** Nessie consumes the same public host SDK as a third-party application. It holds no model/chat state. */
export const SiteAgentHostProvider = ({ children }: { children: ReactNode }) => {
  const pilot = useSiteAgentPilot()
  const config = pilot.data as typeof pilot.data & { installationPublicId?: string; apiOrigin?: string }
  const enabled = config?.enabled === true && Boolean(config.installationPublicId)
  const location = useLocation()
  const navigation = usePhoneNavigation()
  const wide = useViewport().atLeast.lg
  const [mode, setMode] = useTabParam('assistant', MODES, 'help')
  const [fallbackOpen, setFallbackOpen] = useState(false)
  const [mount] = useState(() => {
    const element = document.createElement('div')
    element.className = 'flex min-h-0 flex-1 flex-col'
    element.setAttribute('data-nessie-site-agent-ignore', '')
    return element
  })
  const handle = useRef<ReturnType<typeof loadSiteAgentHost> | null>(null)
  const [store] = useState(createSiteAgentRailStore)
  const latest = useRef({ location, navigation, wide, setMode })
  latest.current = { location, navigation, wide, setMode }
  const currentRail = useCallback(() => store.rail(latest.current.location.pathname), [store])
  const show = useCallback((next: SiteAgentMode) => {
    latest.current.setMode(next)
    const rail = currentRail()
    if (rail) rail.show()
    else setFallbackOpen(true)
  }, [currentRail])
  const registerRail = useCallback((id: string, rail: SiteAgentRail) => {
    return store.registerRail(id, rail)
  }, [store])
  useEffect(() => {
    if (!enabled || !config?.installationPublicId) return
    const current = loadSiteAgentHost({ installationId: config.installationPublicId,
      apiOrigin: config.apiOrigin || getBaseUrl() || window.location.origin,
      mount, launcher: false, open: true,
      routeTemplate: () => siteAgentRouteTemplate(latest.current.location.pathname),
      roots: () => siteAgentPageRoots(document), showHelp: show,
      back: () => latest.current.navigation?.performBack(),
      beforeAction: async () => {
        const rail = currentRail()
        if (rail && !rail.wide) rail.close()
        else if (!rail && !latest.current.wide) setFallbackOpen(false)
        else return
        await new Promise<void>((resolve) => setTimeout(resolve, 350))
      },
    })
    handle.current = current
    return () => { current.dispose(); if (handle.current === current) handle.current = null }
  }, [config?.apiOrigin, config?.installationPublicId, currentRail, enabled, mount, show])
  useLayoutEffect(() => { handle.current?.notifyRoute() }, [location.pathname, location.search])
  const value = { enabled, mode, setMode, show, fallbackOpen, closeFallback: () => setFallbackOpen(false),
    registerRail, mount, globalRail: true, railStore: store }
  return <SiteAgentDrawerContext.Provider value={value}>
    {children}
  </SiteAgentDrawerContext.Provider>
}
