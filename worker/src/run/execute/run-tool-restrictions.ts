import {
  TREG_PUBLIC_TOOL_IDS,
  HISTORY_LOOKUP_TOOL_ID, MESSAGE_HISTORY_TOOL_ID,
  MEMORY_SAVE_TOOL_ID, MEMORY_SEARCH_TOOL_ID, MEMORY_READ_TOOL_ID,
} from '@nessie/runtime'

/**
 * The memory tools, withheld from a run woken by someone outside the workspace
 * (a customer's wake, an untrusted event): such a run recalls nothing, and what
 * it was handed must not be able to search, or write, the team's memory.
 */
export const CONFINED_RUN_MEMORY_TOOL_IDS: readonly string[] = [
  MEMORY_SEARCH_TOOL_ID, MEMORY_SAVE_TOOL_ID, MEMORY_READ_TOOL_ID,
]
/** A private ticket receives only its filtered work window, never its owner's other conversations. */
export const PRIVATE_TICKET_HISTORY_TOOL_IDS: ReadonlySet<string> = new Set([
  ...CONFINED_RUN_MEMORY_TOOL_IDS, HISTORY_LOOKUP_TOOL_ID, MESSAGE_HISTORY_TOOL_ID, 'message_search',
])

/** Withheld from, and refused on, a standing run. MCP tools are withheld as a toolset (`withoutMcpTools`). */
export const TICKET_WORK_STANDING_WITHHELD_TOOL_IDS: ReadonlySet<string> = new Set([
  'http_fetch', 'web_fetch', 'web_search', ...TREG_PUBLIC_TOOL_IDS,
  'browser_open', 'browser_observe', 'browser_act', 'browser_download', 'browser_login_request', 'browser_tabs',
  'browser_secret_request', 'browser_secret_fill',
  'browser_control',
  'dashboard_source_probe',
  'delegate', 'capability_use', 'spawn_subtask', 'agent_peer_delegate', 'history_lookup',
  'agent_conversation_start', 'agent_conversation_send', 'agent_conversation_move',
])

// A call can supply context for a shared agent, never a project write,
// delegation, approval or connector capability. Deny unknown tool ids too.
export const VOICE_READ_TOOLS: ReadonlySet<string> = new Set([
  'tool_catalog', 'context_view', 'web_search', 'web_fetch',
  HISTORY_LOOKUP_TOOL_ID, MESSAGE_HISTORY_TOOL_ID, 'message_search',
  MEMORY_READ_TOOL_ID, MEMORY_SEARCH_TOOL_ID,
  'kb_search', 'kb_list', 'kb_page_read', 'kb_workbook_read', 'kb_page_diff', 'kb_page_versions',
  'kb_comments_list', 'team_search', 'ticket_read', 'ticket_list',
])
export const VOICE_READ_ONLY = 'Discuss the proposal here. Ask the person to request changes in writing in this conversation.'
