import { AGENT_CONVERSATION_MOVE_TOOL_ID, LIVE_PROGRESS_START_TOOL_ID, MEMORY_SAVE_TOOL_ID,
  PROJECT_DRIVE_GET_TOOL_ID, PROJECT_DRIVE_SET_TOOL_ID, type ToolCatalog } from '@nessie/runtime'
import { CODE_REVIEWS_READ_TOOL_ID } from '@nessie/schemas'

import { HELPING_HAND_TOOL_IDS } from '../tool-policy.js'

/**
 * What nearly every run on a ticket uses: it reads the ticket, checklist,
 * evals and coding session, moves the session or ticket on, leaves a comment,
 * and schedules its next check-back. Loaded from the start, a run does not
 * spend turns loading them mid-run and invalidating its prompt cache.
 */
export const TICKET_WORK_STARTUP_TOOL_IDS: readonly string[] = [
  'ticket_list', 'ticket_read', 'ticket_update', 'ticket_move', 'ticket_board_read',
  'ticket_comment_list', 'ticket_comment_add',
  'ticket_evals_read', 'ticket_evals_update',
  'ticket_checklist_read', 'ticket_checklist_step_update',
  'check_back_in',
  'kb_page_read', 'skill_read',
  'dev_thread_read', 'dev_thread_send', 'dev_thread_configure', 'dev_thread_move', 'dev_thread_publish',
  'dev_thread_coordinate',
  'dev_thread_start', 'dev_thread_wait', 'dev_thread_recover', 'dev_machines',
  'dev_thread_review', 'dev_thread_organize',
]

/**
 * The operations a run starts with already loaded. Where a person is there,
 * a complaint, "where do I…" or "shorter answers, please" is then acted on in
 * the turn it is said, without a search for the tool first. "Live progress on
 * these tickets" needs its tool in sight: an agent that has to search for one
 * looks for tickets, and answers with a list or builds a dashboard. Asked what a
 * code review found, it likewise reads whatever tickets it can find, so the reading
 * half of code reviews is in sight too and names the half that changes things.
 *
 * They go beside what the catalog already holds and never displace it: on a
 * small model, what does not fit the schema room is left to be loaded when it
 * is needed. Only operations the run admitted are there to load. `first` is
 * what this turn is known to need, ahead of the general ones.
 */
export const holdStartupTools = (
  catalog: ToolCatalog,
  options: { liveRequester: boolean; first?: readonly string[]; ticketWork?: boolean; hasTicketTrigger?: boolean },
): void => {
  const startup = [...(options.first ?? []), ...(options.ticketWork ? TICKET_WORK_STARTUP_TOOL_IDS : []),
    'system_tool_feedback',
    ...(options.liveRequester ? [MEMORY_SAVE_TOOL_ID, ...HELPING_HAND_TOOL_IDS, 'kelpie_browsers',
      LIVE_PROGRESS_START_TOOL_ID, CODE_REVIEWS_READ_TOOL_ID,
      ...(options.hasTicketTrigger ? [PROJECT_DRIVE_SET_TOOL_ID, PROJECT_DRIVE_GET_TOOL_ID] : [])] : [])]
  catalog.execute({ action: 'load',
    operationIds: [...catalog.snapshot().activeIds, ...startup.filter((id) => catalog.hasOperation(id))] })
}

/** Last in the selection so a full schema budget leaves Move available through the catalogue. */
export const offerConversationMove = (catalog: ToolCatalog, liveRequester: boolean, offered: boolean): void => {
  if (liveRequester && offered) catalog.offerIfRoom(AGENT_CONVERSATION_MOVE_TOOL_ID)
}
