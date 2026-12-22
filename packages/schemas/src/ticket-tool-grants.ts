/**
 * Tools a ticket's own grants carry. Checklist, Evals and dependencies belong to the ticket,
 * so the ticket access an agent already holds includes them at the same level:
 * any ticket read grant includes the reads, any ticket write grant the writes
 * too. An explicit entry for the tool itself always wins. Policy ids only,
 * never message content.
 */
const INHERITED_READS = ['ticket_checklist_read', 'ticket_evals_read']
const INHERITED_WRITES = ['ticket_checklist_apply', 'ticket_checklist_step_update', 'ticket_evals_update', 'ticket_verify_live',
  'ticket_dependencies_update']
export const TICKET_INHERITED_TOOL_IDS: readonly string[] = [...INHERITED_READS, ...INHERITED_WRITES]

const TICKET_WRITE_GRANTS = ['ticket_create', 'ticket_update', 'ticket_assign', 'ticket_move', 'ticket_transition',
  'ticket_comment_add', 'ticket_comment_update', 'ticket_comment_delete', 'ticket_attachment_add', 'ticket_document_link_add',
  'ticket_attachment_remove', 'ticket_label_create', 'ticket_iteration_set', 'ticket_archive_done', 'ticket_board_create']
const TICKET_READ_GRANTS = ['ticket_list', 'ticket_read', 'ticket_board_read', 'ticket_search', 'ticket_search_remote',
  'ticket_people_read', 'ticket_labels_read', 'ticket_comment_list', 'ticket_attachment_list', 'ticket_fields_read']

export const ticketInheritedToolPolicyValue = (
  toolId: string, policy: Readonly<Record<string, boolean>> | null | undefined,
): boolean | undefined => {
  if (!TICKET_INHERITED_TOOL_IDS.includes(toolId)) return policy?.[toolId]
  if (policy?.[toolId] !== undefined) return policy[toolId]
  const grants = INHERITED_READS.includes(toolId)
    ? [...TICKET_WRITE_GRANTS, ...TICKET_READ_GRANTS] : TICKET_WRITE_GRANTS
  return grants.some((id) => policy?.[id] === true) ? true : undefined
}
