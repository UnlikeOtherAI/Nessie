import { createContext, useContext } from 'react'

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
}

export const ComposerPolicyContext = createContext<ComposerPolicy>({ plain: false })

export const useComposerPolicy = (): ComposerPolicy => useContext(ComposerPolicyContext)
