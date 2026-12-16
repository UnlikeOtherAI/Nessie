import {
  CLIENTS_AFFILIATION_CONFIRM_TOOL_ID,
  CLIENTS_AFFILIATION_CREATE_TOOL_ID,
  CLIENTS_AFFILIATION_PREPARE_TOOL_ID,
  CLIENTS_HANDOVER_TOOL_ID,
  CLIENTS_IDENTITY_ASSIGN_TOOL_ID,
  CLIENTS_IDENTITY_CRM_SEARCH_TOOL_ID,
  CLIENTS_IDENTITY_LOOKUP_TOOL_ID,
  CLIENTS_CRM_SUGGESTIONS_TOOL_ID,
  CLIENTS_CRM_SUGGESTION_DECIDE_TOOL_ID,
  CLIENTS_CRM_SUGGESTION_CONFIRM_TOOL_ID,
  CLIENTS_LIST_TOOL_ID,
  CLIENTS_READ_TOOL_ID,
  CLIENTS_REPLY_TOOL_ID,
  CLIENTS_TEXT_TOOL_ID,
  CLIENTS_ASK_TOOL_ID,
  CLIENTS_TASKS_TOOL_ID,
  CLIENTS_TASKS_READ_TOOL_ID,
} from '@nessie/runtime'
import { runSupportReport } from './pa-tools/support-report.js'
import { SUPPORT_INTAKE, CLIENTS_BATCH_PROPOSE_TOOL_ID, CLIENTS_SERVICE_REQUEST_TOOL_ID,
  CLIENTS_MESSAGE_PREPARE_TOOL_ID, CLIENTS_MESSAGE_REVISE_TOOL_ID, CLIENTS_OUTBOX_READ_TOOL_ID,
  CLIENTS_SERVICES_TOOL_ID, CLIENTS_TEMPLATE_LIST_TOOL_ID,
  CLIENTS_CRM_WATCH_TOOL_ID, CLIENTS_OUTREACH_MANAGE_TOOL_ID, CLIENTS_TEMPLATE_MANAGE_TOOL_ID,
  CLIENTS_EMAIL_ACCOUNT_MANAGE_TOOL_ID, CLIENTS_WORKSPACE_CHANGE_TOOL_ID, CLIENTS_WORKSPACE_READ_TOOL_ID,
  CLIENTS_CRM_PROFILE_READ_TOOL_ID, CLIENTS_CRM_PROFILE_WRITE_TOOL_ID,
  CLIENTS_CRM_READ_TOOL_ID, CLIENTS_CRM_RECORD_WRITE_TOOL_ID, CLIENTS_CRM_SCHEMA_WRITE_TOOL_ID,
  CLIENTS_OUTREACH_READ_TOOL_ID, CLIENTS_OUTCOMES_READ_TOOL_ID, CLIENTS_RECORD_TOOL_ID } from '@nessie/schemas'
import { runClientsManagementTool } from './pa-tools/clients-management.js'

import { runClientsBatchProposeTool, runClientsTemplateListTool } from './pa-tools/clients-batch-tool.js'
import {
  runClientsMessagePrepareTool,
  runClientsMessageReviseTool,
  runClientsOutboxReadTool,
} from './pa-tools/clients-outbox-tool.js'
import {
  runClientsHandoverTool,
  runClientsListTool,
  runClientsReadTool,
  runClientsReplyTool,
} from './pa-tools/clients-tools.js'
import { runClientsTextTool } from './pa-tools/clients-text-tool.js'
import { runClientsIdentityTool, runClientsTasksReadTool } from './pa-tools/clients-identity-tool.js'
import { runClientsOutreachReadTool } from './pa-tools/clients-outreach-read.js'
import { runClientsAskTool } from './pa-tools/clients-question.js'
import { runClientsServiceRequestTool, runClientsServicesTool } from './pa-tools/clients-service-request.js'
import { runClientsRecordTool } from './pa-tools/clients-record.js'
import { runClientsOutcomesReadTool } from './pa-tools/clients-outcomes-read.js'
import type { AgenticToolResult, BuiltinToolRuntimeContext } from './tool-types.js'
import { wrapTool } from './tool-util.js'

/**
 * The Clients family (docs/plans/2026-09-28-comms/meta-channel-agents.md §4),
 * dispatched together so the generic run dispatcher stays orchestration.
 * Null for every other tool.
 */
export const dispatchClientsTool = (
  toolName: string,
  args: Record<string, unknown>,
  context: BuiltinToolRuntimeContext,
  inputSummary: string,
): Promise<AgenticToolResult> | null => {
  switch (toolName) {
    case SUPPORT_INTAKE:
      return wrapTool(inputSummary, () => runSupportReport(context, args))
    case CLIENTS_CRM_WATCH_TOOL_ID:
    case CLIENTS_EMAIL_ACCOUNT_MANAGE_TOOL_ID:
    case CLIENTS_WORKSPACE_READ_TOOL_ID:
    case CLIENTS_WORKSPACE_CHANGE_TOOL_ID:
    case CLIENTS_OUTREACH_MANAGE_TOOL_ID:
    case CLIENTS_TEMPLATE_MANAGE_TOOL_ID:
    case CLIENTS_CRM_PROFILE_READ_TOOL_ID:
    case CLIENTS_CRM_PROFILE_WRITE_TOOL_ID:
    case CLIENTS_CRM_READ_TOOL_ID:
    case CLIENTS_CRM_RECORD_WRITE_TOOL_ID:
    case CLIENTS_CRM_SCHEMA_WRITE_TOOL_ID:
      return wrapTool(inputSummary, () => runClientsManagementTool(toolName, context, args))
    case CLIENTS_ASK_TOOL_ID:
      return wrapTool(inputSummary, () => runClientsAskTool(context, args))
    case CLIENTS_SERVICES_TOOL_ID:
      return wrapTool(inputSummary, () => runClientsServicesTool(context, args))
    case CLIENTS_SERVICE_REQUEST_TOOL_ID:
      return wrapTool(inputSummary, () => runClientsServiceRequestTool(context, args))
    case CLIENTS_RECORD_TOOL_ID:
      return wrapTool(inputSummary, () => runClientsRecordTool(context, args))
    case CLIENTS_OUTCOMES_READ_TOOL_ID:
      return wrapTool(inputSummary, () => runClientsOutcomesReadTool(context, args))
    case CLIENTS_LIST_TOOL_ID:
      return wrapTool(inputSummary, () => runClientsListTool(context, args))
    case CLIENTS_READ_TOOL_ID:
      return wrapTool(inputSummary, () => runClientsReadTool(context, args))
    case CLIENTS_REPLY_TOOL_ID:
      return wrapTool(inputSummary, () => runClientsReplyTool(context, args))
    case CLIENTS_HANDOVER_TOOL_ID:
      return wrapTool(inputSummary, () => runClientsHandoverTool(context, args))
    case CLIENTS_TEXT_TOOL_ID:
      return wrapTool(inputSummary, () => runClientsTextTool(context, args))
    case CLIENTS_BATCH_PROPOSE_TOOL_ID:
      return wrapTool(inputSummary, () => runClientsBatchProposeTool(context, args))
    case CLIENTS_TEMPLATE_LIST_TOOL_ID:
      return wrapTool(inputSummary, () => runClientsTemplateListTool(context, args))
    case CLIENTS_MESSAGE_PREPARE_TOOL_ID:
      return wrapTool(inputSummary, () => runClientsMessagePrepareTool(context, args))
    case CLIENTS_MESSAGE_REVISE_TOOL_ID:
      return wrapTool(inputSummary, () => runClientsMessageReviseTool(context, args))
    case CLIENTS_OUTBOX_READ_TOOL_ID:
      return wrapTool(inputSummary, () => runClientsOutboxReadTool(context, args))
    case CLIENTS_OUTREACH_READ_TOOL_ID:
      return wrapTool(inputSummary, () => runClientsOutreachReadTool(context, args))
    case CLIENTS_TASKS_READ_TOOL_ID:
      return wrapTool(inputSummary, () => runClientsTasksReadTool(context, args))
    case CLIENTS_TASKS_TOOL_ID:
    case CLIENTS_IDENTITY_LOOKUP_TOOL_ID:
    case CLIENTS_IDENTITY_CRM_SEARCH_TOOL_ID:
    case CLIENTS_IDENTITY_ASSIGN_TOOL_ID:
    case CLIENTS_AFFILIATION_PREPARE_TOOL_ID:
    case CLIENTS_AFFILIATION_CREATE_TOOL_ID:
    case CLIENTS_AFFILIATION_CONFIRM_TOOL_ID:
    case CLIENTS_CRM_SUGGESTIONS_TOOL_ID:
    case CLIENTS_CRM_SUGGESTION_DECIDE_TOOL_ID:
    case CLIENTS_CRM_SUGGESTION_CONFIRM_TOOL_ID:
      return wrapTool(inputSummary, () => runClientsIdentityTool(toolName, context, args))
    default:
      return null
  }
}
