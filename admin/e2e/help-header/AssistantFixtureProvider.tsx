import { useCallback, useState, type ReactNode } from 'react'
import { useLocation } from 'react-router-dom'
import { SiteAgentContext, SiteAgentDrawerContext, type SiteAgentMode, type SiteAgentRail } from '../../src/providers/site-agent-context'
import { createSiteAgentRailStore } from '../../src/providers/site-agent-rail-store'
import { SiteAgentGlobalRail } from '../../src/components/shared/SiteAgentGlobalRail'

/** Existing real-page fixtures can opt into the shared assistant, without model calls. */
export const AssistantFixtureProvider = ({ children }: { children: ReactNode }) => {
  const path = useLocation().pathname
  const [store] = useState(createSiteAgentRailStore)
  const [mode, rememberMode] = useState<SiteAgentMode>('help')
  const [chatOpen, setChatOpen] = useState(false)
  const setMode = (next: SiteAgentMode) => {
    rememberMode(next)
    if (next === 'chat') setChatOpen(true)
  }
  const [fallbackOpen, setFallbackOpen] = useState(false)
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
  if (new URLSearchParams(window.location.search).get('assistantFixture') !== '1') return children
  return <SiteAgentContext.Provider value={{ ...drawer, canTeach: false, procedureCandidate: null,
    messages: [], screenshot: null, busy: false, error: null, send: async () => undefined,
    stop: () => undefined, saveProcedure: async () => undefined, saving: false, saved: null }}>
    <SiteAgentDrawerContext.Provider value={drawer}>
      <SiteAgentGlobalRail>{children}</SiteAgentGlobalRail>
    </SiteAgentDrawerContext.Provider>
  </SiteAgentContext.Provider>
}
