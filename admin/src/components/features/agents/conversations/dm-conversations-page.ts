import type { NavigationStyle } from '../../../../lib/navigation-style'
import { AGENT_CONVERSATION_BROWSER_PAGE_SIZE } from './AgentConversationBrowser'
import { SIDEBAR_TREE_PAGE_SIZE } from './sidebar-tree-window'

/**
 * How many rows the first page of an agent DM's own list holds for a reader of
 * this navigation style: the Channels menu's opening list in Tree, the DM's
 * column in Classic.
 *
 * Whatever asks whether the DM holds a conversation, or which one is latest,
 * reads the page the reader's screen reads (the page size is part of the
 * list's cache key), so the answer costs no request the screen would not make
 * and brings the visible list up to date with it.
 */
export const dmConversationsPageSize = (style: NavigationStyle): number =>
  style === 'tree' ? SIDEBAR_TREE_PAGE_SIZE : AGENT_CONVERSATION_BROWSER_PAGE_SIZE
