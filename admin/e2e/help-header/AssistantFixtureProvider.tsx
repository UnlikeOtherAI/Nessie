import { useCallback, useState, type ReactNode } from 'react'
import { useLocation } from 'react-router-dom'
import { SiteAgentContext, SiteAgentDrawerContext, type SiteAgentMode, type SiteAgentRail } from '../../src/providers/site-agent-context'
import { createSiteAgentRailStore } from '../../src/providers/site-agent-rail-store'
import { SiteAgentGlobalRail } from '../../src/components/shared/SiteAgentGlobalRail'
import { useTabParam } from '../../src/navigation/useTabParam'
import { useHelpRailMode, useHelpRailPreference } from '../../src/hooks/useHelpRailPreference'

/** Existing real-page fixtures can opt into the shared assistant, without model calls. */
export const AssistantFixtureProvider = ({ children }: { children: ReactNode }) => {
  const path = useLocation().pathname
  const [store] = useState(createSiteAgentRailStore)
  const [enabled] = useState(() => new URLSearchParams(window.location.search).get('assistantFixture') === '1')
  const [routeMode, selectRouteMode] = useTabParam('assistant', ['help', 'chat', 'page'] as const, 'page')
  const [initialMode] = useState(routeMode)
  const { mode, setMode: rememberMode } = useHelpRailMode(initialMode, path)
  const [chatOpen, setChatOpen] = useState(false)
  const setMode = (next: SiteAgentMode) => {
    rememberMode(next)
    selectRouteMode(next)
    setChatOpen(next === 'chat')
  }
  const { open: fallbackOpen, setOpen: setFallbackOpen } = useHelpRailPreference()
  const registerRail = useCallback((id: string, rail: SiteAgentRail) => store.registerRail(id, rail), [store])
  const show = (next: SiteAgentMode) => {
    setMode(next)
    const rail = store.rail(path)
    if (rail) rail.show()
    else setFallbackOpen(true)
  }
  const drawer = { enabled: true, mode, setMode, show, fallbackOpen, chatOpen,
    suspend: () => setChatOpen(false),
    closeFallback: () => setFallbackOpen(false), registerRail, globalRail: true, railStore: store }
  if (!enabled) return children
  return <SiteAgentContext.Provider value={{ ...drawer, canTeach: false, procedureCandidate: null,
    messages: [], screenshot: null, busy: false, error: null, send: async () => undefined,
    stop: () => undefined, saveProcedure: async () => undefined, saving: false, saved: null }}>
    <SiteAgentDrawerContext.Provider value={drawer}>
      <SiteAgentGlobalRail>
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">{children}</div>
      </SiteAgentGlobalRail>
    </SiteAgentDrawerContext.Provider>
  </SiteAgentContext.Provider>
}
