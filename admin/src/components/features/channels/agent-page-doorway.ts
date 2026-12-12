/**
 * From a conversation with one agent to that agent's own page.
 *
 * The page (`/admin/agents/:id`) is where the agent's instructions, what it
 * may use and its setup are read and changed, by whoever may. The
 * conversation once repeated part of that in an Agent section; it now offers
 * one quiet control in its header instead, so the two cannot drift apart.
 *
 * The action lives here rather than inside `ChannelHeader` so it can be pinned
 * without a DOM, as the rename doorway (`rename-conversation.ts`) and the
 * agent tools' doorway (`tool-rail/chat-tools.ts`) are.
 */

import type { AgentRecord } from '../../../lib/api-client'
import type { PageHeaderAction } from '../../shared/ResponsivePageHeader'

export const AGENT_PAGE_ACTION_ID = 'agent-page'

/**
 * Below Details (60) and above the call and search controls: on a width that
 * cannot hold every control it folds into "More" after them, where its label
 * names it. Never `primary`: it opens a page, it does not start anything.
 */
export const AGENT_PAGE_ACTION_PRIORITY = 55

export const agentPagePath = (agentId: string): string => `/admin/agents/${agentId}`

/**
 * The doorway as conversation-header data — one action, or none. It exists
 * exactly where the conversation has a single agent (`resolveConversationAgent`):
 * a room's agents are opened from its Details, and a conversation with two has
 * no one page to open.
 *
 * Everybody who can read the conversation can read that agent's page
 * (`GET /api/v1/agents/:id` answers whoever is entitled to the agent, built-in
 * agents included), so the control never leads to a refusal.
 */
export const agentPageHeaderActions = ({
  agent,
  onOpen,
  t,
}: {
  /** The one agent this conversation is with, or null. */
  agent: Pick<AgentRecord, 'id'> | null
  /** Opens a route as a person's own navigation (`useOpenRoute`); the caller owns it. */
  onOpen: (path: string) => void
  t: (key: string) => string
}): PageHeaderAction[] =>
  agent === null
    ? []
    : [{
        // Icon-only, like every other control in this header; the label is the
        // accessible name, the tooltip and the row's text inside "More".
        compact: true,
        icon: 'bot',
        id: AGENT_PAGE_ACTION_ID,
        label: t('header.openAgentPage'),
        onSelect: () => onOpen(agentPagePath(agent.id)),
        priority: AGENT_PAGE_ACTION_PRIORITY,
      }]
