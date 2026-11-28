import type { SiteAgentHostResourceReference } from '@nessie/site-agent-browser'
import { createContext, useContext, useSyncExternalStore } from 'react'
import type { SiteAgentFailure } from '../lib/site-agent-failure'
import type { SiteAgentRailStore } from './site-agent-rail-store'

export type SiteAgentMode = 'help' | 'chat' | 'page'
export type SiteAgentChatMessage = { role: 'user' | 'assistant'; content: string; cards?: SiteAgentHostResourceReference[];
  source?: 'finance-help' }
export type SiteAgentScreenshotPreview = { dataUrl: string; width: number; height: number }
export type SiteAgentRail = { path: string; show: () => void; close: () => void; wide: boolean; open?: boolean }
export type SiteAgentContextValue = {
  enabled: boolean
  canTeach: boolean
  procedureCandidate: string | null
  mode: SiteAgentMode
  setMode: (mode: SiteAgentMode) => void
  show: (mode: SiteAgentMode) => void
  fallbackOpen: boolean
  closeFallback: () => void
  registerRail: (id: string, rail: SiteAgentRail) => () => void
  canSend?: boolean
  prependMessages?: (messages: SiteAgentChatMessage[]) => void
  replaceMessages?: (messages: SiteAgentChatMessage[]) => void
  messages: SiteAgentChatMessage[]
  screenshot: SiteAgentScreenshotPreview | null
  busy: boolean
  error: SiteAgentFailure | null
  send: (message: string) => Promise<void>
  stop: () => void
  saveProcedure: (candidate: string) => Promise<void>
  saving: boolean
  saved: 'saved' | 'refused' | null
}

export const SiteAgentContext = createContext<SiteAgentContextValue | null>(null)
export const useSiteAgent = () => useContext(SiteAgentContext)

export type SiteAgentDrawerContextValue = Pick<SiteAgentContextValue,
  'enabled' | 'mode' | 'setMode' | 'show' | 'fallbackOpen' | 'closeFallback' | 'registerRail'> & {
    mount?: HTMLElement | null
    suspend?: () => void
    /** Whether Chat is on screen; showing it loads the frame the first time, or resumes it. */
    setChatVisible?: (visible: boolean) => void
    chatOpen?: boolean
    actionHidden?: boolean
    /** Overlay whose own Help doorway last opened this rail; never raises a background rail. */
    overlayRequest?: { owner: symbol | null } | null
    globalRail?: boolean
    railStore?: SiteAgentRailStore
    connection?: { loading: boolean; retry: () => void }
  }
export const SiteAgentDrawerContext = createContext<SiteAgentDrawerContextValue | null>(null)
export const useSiteAgentDrawer = (): SiteAgentDrawerContextValue | null => useContext(SiteAgentDrawerContext)

/** The shared rail and its header action read and dismiss the same visible state. */
export const useSiteAgentRail = (path: string) => {
  const drawer = useSiteAgentDrawer()
  const store = drawer?.railStore
  useSyncExternalStore(store?.subscribe ?? NEVER_CHANGES, store?.getSnapshot ?? ZERO, ZERO)
  const rail = store?.rail(path)
  const open = Boolean(drawer?.enabled && (drawer.globalRail
    ? drawer.fallbackOpen && !drawer.actionHidden
    : (rail?.open ?? drawer.fallbackOpen) || (drawer.chatOpen && !drawer.actionHidden)))
  const close = () => {
    drawer?.suspend?.()
    if (rail) rail.close()
    else drawer?.closeFallback()
  }
  return { open, close }
}

const NEVER_CHANGES = () => () => undefined
const ZERO = () => 0

/** The specialist available on this page, if its own permissions allow it. */
export const useSiteAgentPageAssistant = (path: string) => {
  const store = useSiteAgentDrawer()?.railStore
  useSyncExternalStore(store?.subscribe ?? NEVER_CHANGES, store?.getSnapshot ?? ZERO, ZERO)
  return store?.pageAssistant(path)
}

/** Resolve unavailable URL choices without exposing an empty panel. */
export const siteAgentRailMode = (mode: SiteAgentMode, hasHelp: boolean, hasAssistant: boolean): SiteAgentMode =>
  hasAssistant && mode === 'page' ? 'page' : hasHelp && mode === 'help' ? 'help' : 'chat'

/** Only real page guidance enables the Help choice beside Chat. */
export const useSiteAgentHelp = (path: string): boolean => {
  const store = useSiteAgentDrawer()?.railStore
  useSyncExternalStore(store?.subscribe ?? NEVER_CHANGES, store?.getSnapshot ?? ZERO, ZERO)
  return Boolean(store?.help(path))
}
