import { createContext, useContext } from 'react'

export type SiteAgentMode = 'help' | 'chat'
export type SiteAgentChatMessage = { role: 'user' | 'assistant'; content: string }
export type SiteAgentRail = { path: string; show: () => void; close: () => void; wide: boolean }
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
  busy: boolean
  error: boolean
  send: (message: string) => Promise<void>
  stop: () => void
  saveProcedure: (candidate: string) => Promise<void>
  saving: boolean
  saved: 'saved' | 'refused' | null
}

export const SiteAgentContext = createContext<SiteAgentContextValue | null>(null)
export const useSiteAgent = () => useContext(SiteAgentContext)
