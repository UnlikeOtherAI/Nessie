import { createContext, useContext, type ReactNode } from 'react'

import type { AgentRecord } from '../../../lib/api-client'

/**
 * What a surface lets its conversation's message box offer. The work
 * interface offers everything; a surface that wants a plain box (the family's
 * chats, docs/plans/2026-11-17-family-teams/build.md → "Open items") provides
 * a narrower policy around the shared conversation, which keeps one composer
 * rather than a second one.
 */
export type ComposerPolicy = {
  /**
   * Mention, emoji, files and voice only: no `#` room mention, no research
   * brief, no goal, no run on a computer and no browser.
   */
  plain: boolean
  /** Whether the `@` typeahead offers this agent; absent offers every agent the room's list holds. */
  offersAgent?: (agent: Pick<AgentRecord, 'agentKind' | 'systemManaged'>) => boolean
  /** The box stays open at rest, with its buttons in view. */
  open?: boolean
  /** What the next message is about, over the box: the owning surface sends it with the message. */
  subject?: ReactNode
  /** The owning surface's own buttons, in the box's toolbar. */
  tools?: ReactNode
  /** Files pasted into the box or dropped on the conversation, where the surface keeps them itself. */
  takeFiles?: (files: File[]) => void
  /** Something the message is about is still being saved: it cannot go yet. */
  holdSend?: boolean
  /** The message has gone out. */
  onSent?: () => void
  /** Whether an agent is answering in this conversation now. */
  onWorking?: (working: boolean) => void
  /** The box's words while an agent works and would read a message at its next step. */
  workingPlaceholder?: string
}

export const ComposerPolicyContext = createContext<ComposerPolicy>({ plain: false })

export const useComposerPolicy = (): ComposerPolicy => useContext(ComposerPolicyContext)
