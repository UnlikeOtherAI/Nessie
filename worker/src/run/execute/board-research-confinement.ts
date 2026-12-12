/**
 * Protocol identities, never text/name heuristics. Sponsorship grants no mail, setup, delegation or Computer
 * access.
 */
export const BOARD_RESEARCH_BUILTIN_TOOL_IDS: ReadonlySet<string> = new Set([
  'tool_catalog', 'system_tool_feedback', 'web_search', 'web_fetch',
  'ticket_list', 'ticket_read', 'ticket_board_read', 'ticket_update', 'ticket_move', 'ticket_transition',
  'ticket_checklist_read', 'ticket_checklist_apply', 'ticket_checklist_step_update',
  'ticket_evals_read', 'ticket_evals_update',
  'ticket_labels_read', 'ticket_comment_list', 'ticket_comment_add', 'ticket_attachment_list', 'ticket_research_ready',
  'kb_list', 'kb_search', 'kb_page_read', 'kb_workbook_read', 'kb_document_compose', 'kb_document_edit',
  'todo_start', 'todo_step_update', 'check_back_in', 'list_check_back_ins', 'cancel_check_back_in',
])

export const BOARD_RESEARCH_TOOL_REFUSAL = 'This company-research workflow permits only its ticket, '
  + 'source reads, dossier, generic To-do and explicitly sponsored CRM actions. It cannot use this operation.'

/** Mutating the canonical board is confined to this work's ticket; reading the backlog stays lawful. */
export const BOARD_RESEARCH_TICKET_MUTATION_IDS: ReadonlySet<string> = new Set([
  'ticket_update', 'ticket_move', 'ticket_transition', 'ticket_checklist_apply',
  'ticket_checklist_step_update', 'ticket_evals_update', 'ticket_comment_add', 'ticket_research_ready',
])
