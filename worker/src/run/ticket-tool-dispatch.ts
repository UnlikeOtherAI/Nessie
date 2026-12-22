import {
  runTicketListTool,
  runTicketSearchTool,
  runTicketSearchRemoteTool,
  runTicketPeopleReadTool,
  runTicketReadTool,
  runTicketChecklistReadTool,
  runBoardResearchReadyTool,
  runTicketChecklistApplyTool,
  runTicketChecklistStepUpdateTool,
  runTicketEvalsReadTool,
  runTicketEvalsUpdateTool,
  runTicketVerifyLiveTool,
  runTicketBoardReadTool,
  runTicketBoardCreateTool,
  runTicketFieldsReadTool,
  runTicketCreateTool,
  runTicketUpdateTool,
  runTicketAssignTool,
  runTicketMoveTool,
  runTicketTransitionTool,
  runTicketIterationSetTool,
  runTicketArchiveDoneTool,
  runTicketActivityTool,
} from './pa-tools.js'
import { runTicketDependenciesUpdateTool } from './pa-tools/ticket-dependencies.js'
import { runTicketDocumentLinkAddTool } from './pa-tools/ticket-document-link.js'
import { runDevThread } from './dev-thread-tools.js'
import type { BuiltinToolRuntimeContext } from './tool-types.js'
import { wrapTool } from './tool-util.js'

export function dispatchTicketTool(toolName: string, args: Record<string, unknown>,
  context: BuiltinToolRuntimeContext, inputSummary: string) {
  if (toolName.startsWith('dev_thread_')) return wrapTool('Ticket thread', async () =>
    ({ outputPreview: JSON.stringify(await runDevThread(toolName, args, context)) }))
  switch (toolName) {
    case 'ticket_list':
      return wrapTool(inputSummary, () => runTicketListTool(context, args))
    case 'ticket_search':
      return wrapTool(inputSummary, () => runTicketSearchTool(context, args))
    case 'ticket_document_link_add':
      return wrapTool(inputSummary, () => runTicketDocumentLinkAddTool(context, args))
    case 'ticket_search_remote':
      return wrapTool(inputSummary, () => runTicketSearchRemoteTool(context, args))
    case 'ticket_people_read':
      return wrapTool(inputSummary, () => runTicketPeopleReadTool(context, args))
    case 'ticket_read':
      return wrapTool(inputSummary, () => runTicketReadTool(context, args))
    case 'ticket_checklist_read':
      return wrapTool(inputSummary, () => runTicketChecklistReadTool(context, args))
    case 'ticket_research_ready':
      return wrapTool(inputSummary, () => runBoardResearchReadyTool(context, args))
    case 'ticket_checklist_apply':
      return wrapTool(inputSummary, () => runTicketChecklistApplyTool(context, args))
    case 'ticket_checklist_step_update':
      return wrapTool(inputSummary, () => runTicketChecklistStepUpdateTool(context, args))
    case 'ticket_evals_read':
      return wrapTool(inputSummary, () => runTicketEvalsReadTool(context, args))
    case 'ticket_evals_update':
      return wrapTool(inputSummary, () => runTicketEvalsUpdateTool(context, args))
    case 'ticket_dependencies_update':
      return wrapTool(inputSummary, () => runTicketDependenciesUpdateTool(context, args))
    case 'ticket_verify_live':
      return wrapTool(inputSummary, () => runTicketVerifyLiveTool(context, args))
    case 'ticket_board_read':
      return wrapTool(inputSummary, () => runTicketBoardReadTool(context, args))
    case 'ticket_board_create':
      return wrapTool(inputSummary, () => runTicketBoardCreateTool(context, args))
    case 'ticket_fields_read':
      return wrapTool(inputSummary, () => runTicketFieldsReadTool(context, args))
    case 'ticket_create':
      return wrapTool(inputSummary, () => runTicketCreateTool(context, args))
    case 'ticket_update':
      return wrapTool(inputSummary, () => runTicketUpdateTool(context, args))
    case 'ticket_assign':
      return wrapTool(inputSummary, () => runTicketAssignTool(context, args))
    case 'ticket_move':
      return wrapTool(inputSummary, () => runTicketMoveTool(context, args))
    case 'ticket_transition':
      return wrapTool(inputSummary, () => runTicketTransitionTool(context, args))
    case 'ticket_iteration_set':
      return wrapTool(inputSummary, () => runTicketIterationSetTool(context, args))
    case 'ticket_archive_done':
      return wrapTool(inputSummary, () => runTicketArchiveDoneTool(context, args))
    case 'ticket_activity':
      return wrapTool(inputSummary, () => runTicketActivityTool(context, args))
    default: return null
  }
}
