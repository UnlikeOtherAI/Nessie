import { useEffect, useRef, type ReactNode } from 'react'
import { useLocation } from 'react-router-dom'
import { createPageTools, registerPageWebMcp, siteAgentHostRoots } from '@nessie/site-agent-browser'
import type { ApiClient } from '@nessie/client-core'
import { AuthSessionContext, type AuthSessionContextValue } from '../../src/providers/auth-session-context'
import { SiteAgentHostProvider } from '../../src/providers/SiteAgentHostProvider'
import { SiteAgentGlobalRail } from '../../src/components/shared/SiteAgentGlobalRail'
import { useSiteAgentDrawer } from '../../src/providers/site-agent-context'
import { activateTeamContent } from '../../src/lib/team-content-context'
import { financeControlInventory } from './control-inventory'
import { usePhoneNavigation } from '../../src/navigation/PhoneNavigationContext'
import { useViewport } from '../../src/hooks/useViewport'
import { prepareSiteAgentPageAction } from '../../src/providers/site-agent-presentation'

// No host authentication or inference is emulated. Chat exercises the ordinary
// connection-recovery state; browser control uses the real SDK with fixture WebMCP.
export const assistantClient = {
  get: async () => ({ enabled: false, canTeach: false }),
  post: async () => { throw new Error('No backend action belongs to this Finance fixture') },
} as unknown as ApiClient
const session = { me: null, token: null, sessionMode: 'local' } as unknown as AuthSessionContextValue

const NativePageTools = () => {
  const route = useLocation()
  const drawer = useSiteAgentDrawer()
  const navigation = usePhoneNavigation()
  const wide = useViewport().atLeast.lg
  const current = useRef({ route, drawer, navigation, wide })
  current.current = { route, drawer, navigation, wide }
  useEffect(() => {
    const registered = new Map<string, unknown>()
    Object.defineProperty(document, 'modelContext', { configurable: true, value: {
      registerTool: async (tool: { name: string }, owner: { signal: AbortSignal }) => {
        registered.set(tool.name, tool)
        owner.signal.addEventListener('abort', () => registered.delete(tool.name), { once: true })
      },
    } })
    const tools = createPageTools({ document, roots: () => siteAgentHostRoots(document),
      epoch: () => current.current.route.key, showHelp: mode => current.current.drawer?.show(mode),
      back: () => current.current.navigation?.performBackExcludingOwner('overlay:site-agent-global-rail'),
      beforeAction: () => {
        const { drawer, route, wide } = current.current
        return prepareSiteAgentPageAction({ rail: drawer?.railStore?.rail(route.pathname), wide,
          fallbackOpen: drawer?.fallbackOpen ?? false, chatOpen: drawer?.chatOpen,
          closeFallback: () => drawer?.closeFallback(), hideChat: () => drawer?.suspend?.() })
      } })
    let disposed = false
    let release: (() => void) | undefined
    void registerPageWebMcp(document, tools).then(dispose => { if (disposed) dispose(); else release = dispose })
    Object.assign(window, { __financeNativeTools: registered, __financeControlInventory: financeControlInventory })
    return () => { disposed = true; release?.(); tools.dispose(); Reflect.deleteProperty(document, 'modelContext') }
  }, [])
  return null
}

export const FinanceSharedAssistant = ({ children }: { children: ReactNode }) => {
  useEffect(() => activateTeamContent({ apiOrigin: location.origin, userId: 'finance-reader',
    organizationId: 'finance-org', teamId: 'finance-team' }), [])
  return <AuthSessionContext.Provider value={session}><SiteAgentHostProvider>
    <NativePageTools /><SiteAgentGlobalRail>{children}</SiteAgentGlobalRail>
  </SiteAgentHostProvider></AuthSessionContext.Provider>
}
