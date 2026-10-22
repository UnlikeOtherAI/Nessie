import { createContext, useContext } from 'react'
import type { SiteAgentFailure } from '../lib/site-agent-failure'
import type { SiteAgentRailStore } from './site-agent-rail-store'

export type SiteAgentMode = 'help' | 'chat'
export type SiteAgentChatMessage = { role: 'user' | 'assistant'; content: string }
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
    globalRail?: boolean
    railStore?: SiteAgentRailStore
  }
export const SiteAgentDrawerContext = createContext<SiteAgentDrawerContextValue | null>(null)
export const useSiteAgentDrawer = (): SiteAgentDrawerContextValue | null => useContext(SiteAgentDrawerContext)
