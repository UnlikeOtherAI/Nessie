import type { SiteAgentFailure } from '../../../../admin/src/lib/site-agent-conversation'
import type { PageHelp } from './page-help'

export type AssistantView = 'help' | 'chat'

/** What both platforms draw (`AssistantState.swift`, `AssistantState.kt`). */
export type AssistantState = {
  /** Another person or team has another conversation: a draft ends with it. Empty while nobody is signed in. */
  session: string
  enabled: boolean
  canTeach: boolean
  /** The screen in front, by the owner of its native session or by the address of its menu. */
  front: string | null
  /** The screens that show the way to the assistant. */
  offered: string[]
  /** The written help of the screens that have some. */
  help: Record<string, PageHelp>
  /** What the sheet of the screen in front shows. Null: it is closed. */
  open: AssistantView | null
  messages: { id: number; role: 'user' | 'assistant'; content: string }[]
  busy: boolean
  failure: SiteAgentFailure | null
  candidate: string | null
  saving: boolean
  saved: 'saved' | 'refused' | null
}

/** Nobody is signed in. */
export const NOTHING: AssistantState = {
  session: '', enabled: false, canTeach: false, front: null, offered: [], help: {}, open: null, messages: [],
  busy: false, failure: null, candidate: null, saving: false, saved: null,
}
