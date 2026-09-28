import { runNessieLink } from './nessie-link.js'
import { TASK_SET_TOOL_RUNNERS, runTaskSetTool } from './task-set-tools.js'
import { BUILTIN_TOOL_DEFINITIONS } from '@nessie/runtime'
import { appendStubbedBuiltinSchema } from './builtin-toolset-deferred.js'
import { resolveDashboardToolServices } from './pa-tools/dashboard-context.js'
import { runDashboardTool } from './pa-tools/dashboards.js'
import {
  runAppConnectRequestTool,
  runAppSearchTool,
  runCardPostTool,
  runAttachmentListTool,
  runAttachmentReadTool,
  runAttachmentUploadTool,
  runAgentAvatarGenerateTool, runAgentAvatarUpdateTool, runAgentBindChannelTool,
  runAgentConversationStartTool, runAgentConversationsListTool, runAgentCreateTool,
  runAgentDeepWaterAccessSetTool, runAgentListTool, runAgentReadTool,
  runAgentToolAccessInspectTool, runAgentToolAccessSetTool, runAgentToolCatalogTool,
  runAgentTriggerCreateTool, runAgentUpdateTool,
  runAgentDeleteTool, runAgentTriggerDeleteTool, runAgentTriggerListTool,
  runAgentTriggerUpdateTool, runAgentUnbindChannelTool,
  runAuthoredMessageSearchTool,
  runCallStartTool,
  runChannelArchiveTool,
  runChannelCreateTool,
  runChannelFindTool,
  runChannelJoinTool,
  runChannelListTool,
  runChannelUpdateTool,
  runCommsConnectCardTool,
  runConversationReferenceTool,
  runDeepWaterRunUpdateTool,
  runMessageDeleteTool,
  runReactTool,
  runMessageEditTool,
  runMeetingLinkCreateTool,
  runPeopleSearchTool,
  runPersonalAssistantJoinChannelTool,
  runSendMessageTool,
  runTicketArchiveDoneTool,
  runTicketAssignTool,
  runTicketBoardReadTool,
  runTicketFieldsReadTool,
  runTicketCreateTool,
  runTicketIterationSetTool,
  runTicketListTool,
  runTicketMoveTool,
  runTicketPeopleReadTool,
  runTicketReadTool,
  runTicketSearchRemoteTool,
  runTicketSearchTool,
  runTicketTransitionTool,
  runTicketUpdateTool,
  runUpdatePreferencesTool,
  runTodoStartTool,
  runTodoStepUpdateTool,
  runTodoTemplateProposeTool,
  runWorkflowTransformPreviewTool,
  runWorkflowCreateTool,
  runWorkflowInstallTool,
  runWorkflowListTool,
  runWorkflowPreviewTool,
  runWorkflowRunStatusTool,
  runWorkflowRunTool,
  runWorkflowTriggerCreateTool,
  runWorkflowUpdateTool,
  runTeamSearchTool,
  runAgentPeerDelegateTool,
  runAgentSpecialistsReadTool, runAgentSpecialistsSetTool,
  runAgentSpecialistsRemoveTool, runAgentSpecialistsPresentTool,
  runTicketBoardCreateTool,
  runTicketChecklistApplyTool,
  runTicketChecklistReadTool,
  runTicketChecklistStepUpdateTool,
} from './pa-tools.js'
import { dispatchMailTool } from './mail-tool-dispatch.js'
import { runAgentHandoffTool } from './pa-tools/agent-handoff.js'
import { cloudBrowserTool } from './browser-cloud/browser-tools.js'
import { connectorManagementTool } from './pa-tools/connector-dispatch.js'
import { executorManagementTool } from './pa-tools/executor-dispatch.js'
import {
  runCancelScheduledTaskTool,
  runListScheduledTasksTool,
  runScheduleTaskTool,
} from './schedule-tools.js'
import {
  coercePositiveInteger,
  runDocumentReadTool,
  runWebFetchTool,
  runWebSearchTool,
} from './content-tools.js'
import { runSpawnSubtaskTool } from './subtask-tools.js'
import { runAgentSpecialistDelegateTool, runAgentSpecialistStatusTool } from './delegation/tools.js'
import { summarizeToolInput, wrapTool } from './tool-util.js'
import { dispatchKbTool } from './kb-tool-dispatch.js'
import { dispatchMessageReadTool } from './message-read-dispatch.js'
import { dispatchSheetTool } from './sheet-tool-dispatch.js'
import { TICKET_ACTIVITY_TOOL_RUNNERS } from './pa-tools/tickets.js'
import { ticketWorkHostOutputRefusal, ticketWorkToolRefusal } from './execute/ticket-work-setup.js'
import { PROJECT_STRUCTURE_TOOL_RUNNERS } from './pa-tools/provisioning-structure.js'
import { REMINDER_TOOL_RUNNERS } from './pa-tools/check-back-in.js'
import type { AgenticToolResult, BuiltinToolRuntimeContext } from './tool-types.js'
import { dispatchSandboxedBuiltinTool } from './sandboxed-tool-dispatch.js'

// Re-exported so existing importers keep using the './tools.js' entry point.
export {
  runDocumentReadTool,
  runWebFetchTool,
  runWebSearchTool,
  shouldUseDocumentRead,
  shouldUseWebFetch,
  shouldUseWebSearch,
} from './content-tools.js'
export {
  executeWorkflowBuiltinTool,
  type WorkflowBuiltinToolRuntimeContext,
} from './workflow-builtin-tools.js'

export type { AgenticToolResult } from './tool-types.js'

/**
 * The dashboard dispatcher is injected only by unit tests so the top-level
 * builtin routing contract can be verified without constructing a deployment
 * storage service. Production always uses the shared service resolver below.
 */
export type BuiltinToolDependencies = {
  dashboard?: {
    resolveServices: typeof resolveDashboardToolServices
    runTool: typeof runDashboardTool
  }
}

import { coerceJsonEncodedToolArguments } from './tool-argument-coercion.js'

const DEFAULT_BUILTIN_TOOL_DEPENDENCIES: Required<BuiltinToolDependencies> = {
  dashboard: {
    resolveServices: resolveDashboardToolServices,
    runTool: runDashboardTool,
  },
}

const executeBuiltinToolUncorrected = async (
  toolName: string,
  args: Record<string, unknown>,
  context: BuiltinToolRuntimeContext,
  dependencies: BuiltinToolDependencies = DEFAULT_BUILTIN_TOOL_DEPENDENCIES,
): Promise<AgenticToolResult> => {
  const inputSummary = summarizeToolInput(args)
  if (toolName === 'nessie_link') return runNessieLink(args)
  if (Object.hasOwn(TASK_SET_TOOL_RUNNERS, toolName)) {
    return wrapTool(inputSummary, () => runTaskSetTool(toolName, context, args))
  }
  const executorTool = executorManagementTool(toolName, args, context)
  if (executorTool) return wrapTool(inputSummary, executorTool)
  const connectorTool = connectorManagementTool(toolName, args, context)
  if (connectorTool) return wrapTool(inputSummary, connectorTool)
  const browserResult = cloudBrowserTool(toolName, args, context)
  if (browserResult) return browserResult
  const knowledgeBaseResult = dispatchKbTool(toolName, args, context, inputSummary)
  if (knowledgeBaseResult) return knowledgeBaseResult
  const messageReadResult = dispatchMessageReadTool(toolName, args, context, inputSummary)
  if (messageReadResult) return messageReadResult
  const spreadsheetResult = dispatchSheetTool(toolName, args, context, inputSummary)
  if (spreadsheetResult) return spreadsheetResult
  const mailResult = await dispatchMailTool(toolName, args, context, inputSummary)
  if (mailResult) return mailResult
  const sandboxedResult = await dispatchSandboxedBuiltinTool(toolName, args, context, inputSummary)
  if (sandboxedResult) return sandboxedResult
  // Ticket activity, team structure (the project and team a channel lives
  // inside, the read that turns their NAMES into ids, and what a project is
  // made of) and `check_back_in`: dispatched by table.
  const tableTool = [TICKET_ACTIVITY_TOOL_RUNNERS, PROJECT_STRUCTURE_TOOL_RUNNERS, REMINDER_TOOL_RUNNERS]
    .find((table) => Object.hasOwn(table, toolName))?.[toolName]
  if (tableTool) return wrapTool(inputSummary, () => tableTool(context, args))
  switch (toolName) {
    case 'card_post':
      return wrapTool(inputSummary, () => runCardPostTool(context, args))
    // Default-on for every agent that can talk, exactly like `card_post`: what
    // a viewer sees is decided per viewer by the card's own read, and the
    // handler bounds which conversations may be pointed at.
    case 'conversation_reference':
      return wrapTool(inputSummary, () => runConversationReferenceTool(context, args))
    case 'app_search':
      return wrapTool(inputSummary, () => runAppSearchTool(context, args))
    case 'app_connect_request':
      return wrapTool(inputSummary, () => runAppConnectRequestTool(context, args))
    case 'team_search':
      return wrapTool(inputSummary, () =>
        runTeamSearchTool(context, String(args.query ?? ''), args.limit),
      )
    case 'authored_message_search':
      return wrapTool(inputSummary, () =>
        runAuthoredMessageSearchTool(context, String(args.query ?? ''), args.limit),
      )
    case 'people_search':
      return wrapTool(inputSummary, () =>
        runPeopleSearchTool(context, String(args.query ?? ''), args.limit),
      )
    case 'send_message':
      return wrapTool(inputSummary, () =>
        runSendMessageTool(context, {
          attachmentIds: args.attachmentIds,
          channelId:
            typeof args.channelId === 'string' ? args.channelId : undefined,
          content: String(args.content ?? ''),
          targetUserId:
            typeof args.targetUserId === 'string' ? args.targetUserId : undefined,
          threadId:
            typeof args.threadId === 'string' ? args.threadId : undefined,
        }),
      )
    case 'agent_peer_delegate':
      return wrapTool(inputSummary, () => runAgentPeerDelegateTool(context, args))
    case 'agent_specialist_delegate':
      return wrapTool(inputSummary, () => runAgentSpecialistDelegateTool(context, args))
    case 'agent_specialist_status':
      return wrapTool(inputSummary, () => runAgentSpecialistStatusTool(context, args))
    case 'agent_specialists_read':
      return wrapTool(inputSummary, () => runAgentSpecialistsReadTool(context, args))
    case 'agent_specialists_set':
      return wrapTool(inputSummary, () => runAgentSpecialistsSetTool(context, args))
    case 'agent_specialists_remove':
      return wrapTool(inputSummary, () => runAgentSpecialistsRemoveTool(context, args))
    case 'agent_specialists_present':
      return wrapTool(inputSummary, () => runAgentSpecialistsPresentTool(context, args))
    case 'workflow_transform_preview':
      return wrapTool(inputSummary, () =>
        runWorkflowTransformPreviewTool(
          context,
          String(args.expression ?? ''),
          args.sampleJson,
        ),
      )
    case 'workflow_create':
      return wrapTool(inputSummary, () => runWorkflowCreateTool(context, args))
    case 'workflow_update':
      return wrapTool(inputSummary, () => runWorkflowUpdateTool(context, args))
    case 'workflow_list':
      return wrapTool(inputSummary, () => runWorkflowListTool(context, args))
    case 'workflow_install':
      return wrapTool(inputSummary, () => runWorkflowInstallTool(context, args))
    case 'workflow_preview':
      return wrapTool(inputSummary, () => runWorkflowPreviewTool(context, args))
    case 'workflow_run':
      return wrapTool(inputSummary, () => runWorkflowRunTool(context, args))
    case 'workflow_run_status':
      return wrapTool(inputSummary, () => runWorkflowRunStatusTool(context, args))
    case 'workflow_trigger_create':
      return wrapTool(inputSummary, () => runWorkflowTriggerCreateTool(context, args))
    case 'update_preferences':
      return wrapTool(inputSummary, () =>
        runUpdatePreferencesTool(
          context,
          (typeof args.preferences === 'object' && args.preferences !== null
            ? args.preferences
            : null) as Record<string, unknown> | null,
        ),
      )
    // sp-channels: channel lifecycle tools
    case 'channel_find':
      return wrapTool(inputSummary, () =>
        runChannelFindTool(context, {
          query: String(args.query ?? ''),
          limit: args.limit,
        }),
      )
    case 'channel_list':
      return wrapTool(inputSummary, () =>
        runChannelListTool(context, {
          includeArchived:
            typeof args.includeArchived === 'boolean' ? args.includeArchived : undefined,
          limit: args.limit,
        }),
      )
    case 'channel_update':
      return wrapTool(inputSummary, () =>
        runChannelUpdateTool(context, {
          channelId: String(args.channelId ?? ''),
          label: typeof args.label === 'string' ? args.label : undefined,
          topic: typeof args.topic === 'string' ? args.topic : undefined,
          description:
            typeof args.description === 'string' ? args.description : undefined,
        }),
      )
    case 'channel_archive':
      return wrapTool(inputSummary, () =>
        runChannelArchiveTool(context, {
          channelId: String(args.channelId ?? ''),
          archived: typeof args.archived === 'boolean' ? args.archived : undefined,
        }),
      )
    case 'channel_join':
      return wrapTool(inputSummary, () =>
        runChannelJoinTool(context, {
          channelId: String(args.channelId ?? ''),
        }),
      )
    // Team provisioning. These validate their own arguments with zod
    // (the same create-trigger body the route parses), so they take `args` whole.
    case 'channel_create':
      return wrapTool(inputSummary, () => runChannelCreateTool(context, args))
    case 'agent_create':
      return wrapTool(inputSummary, () => runAgentCreateTool(context, args))
    case 'ticket_list':
      return wrapTool(inputSummary, () => runTicketListTool(context, args))
    case 'ticket_search':
      return wrapTool(inputSummary, () => runTicketSearchTool(context, args))
    case 'ticket_search_remote':
      return wrapTool(inputSummary, () => runTicketSearchRemoteTool(context, args))
    case 'ticket_people_read':
      return wrapTool(inputSummary, () => runTicketPeopleReadTool(context, args))
    case 'ticket_read':
      return wrapTool(inputSummary, () => runTicketReadTool(context, args))
    case 'ticket_checklist_read':
      return wrapTool(inputSummary, () => runTicketChecklistReadTool(context, args))
    case 'ticket_checklist_apply':
      return wrapTool(inputSummary, () => runTicketChecklistApplyTool(context, args))
    case 'ticket_checklist_step_update':
      return wrapTool(inputSummary, () => runTicketChecklistStepUpdateTool(context, args))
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
    case 'agent_list':
      return wrapTool(inputSummary, () => runAgentListTool(context, args))
    // Agent configuration: read one agent's record, rewrite it, list the tools
    // this team can actually give it, set its portrait. Authority lives in
    // the shared `canEditAgent` predicate the PUT route uses.
    case 'agent_read':
      return wrapTool(inputSummary, () => runAgentReadTool(context, args))
    case 'agent_update':
      return wrapTool(inputSummary, () => runAgentUpdateTool(context, args))
    case 'agent_tool_catalog':
      return wrapTool(inputSummary, () => runAgentToolCatalogTool(context, args))
    case 'agent_tool_access_set':
      return wrapTool(inputSummary, () => runAgentToolAccessSetTool(context, args))
    case 'agent_tool_access_inspect':
      return wrapTool(inputSummary, () => runAgentToolAccessInspectTool(context, args))
    case 'agent_deepwater_access_set':
      return wrapTool(inputSummary, () => runAgentDeepWaterAccessSetTool(context, args))
    case 'agent_avatar_generate':
      return wrapTool(inputSummary, () => runAgentAvatarGenerateTool(context, args))
    case 'agent_avatar_update':
      return wrapTool(inputSummary, () => runAgentAvatarUpdateTool(context, args))
    case 'agent_bind_channel':
      return wrapTool(inputSummary, () => runAgentBindChannelTool(context, args))
    case 'agent_trigger_create':
      return wrapTool(inputSummary, () => runAgentTriggerCreateTool(context, args))
    case 'agent_delete':
      return wrapTool(inputSummary, () => runAgentDeleteTool(context, args))
    case 'agent_trigger_list':
      return wrapTool(inputSummary, () => runAgentTriggerListTool(context, args))
    case 'agent_trigger_update':
      return wrapTool(inputSummary, () => runAgentTriggerUpdateTool(context, args))
    case 'agent_trigger_delete':
      return wrapTool(inputSummary, () => runAgentTriggerDeleteTool(context, args))
    case 'agent_unbind_channel':
      return wrapTool(inputSummary, () => runAgentUnbindChannelTool(context, args))
    // Conversations with an agent: open one and hand it a job, or list the ones
    // this person can see. `agent_conversations_list` is to a thread id what
    // `agent_list` is to an agent id.
    case 'agent_conversation_start':
      return wrapTool(inputSummary, () => runAgentConversationStartTool(context, args))
    case 'agent_conversations_list':
      return wrapTool(inputSummary, () => runAgentConversationsListTool(context, args))
    // Available to every agent by default; its loop bounds are structural (a
    // global agent and a subtask child never see it — see tool-policy.ts).
    case 'agent_handoff':
      return wrapTool(inputSummary, () => runAgentHandoffTool(context, args))
    // To-do execution. Arguments are validated in the shared-operation callers
    // so context-derived agent/run ids can never be supplied by the model.
    case 'todo_start':
      return wrapTool(inputSummary, () => runTodoStartTool(context, args))
    case 'todo_step_update':
      return wrapTool(inputSummary, () => runTodoStepUpdateTool(context, args))
    case 'todo_template_propose':
      return wrapTool(inputSummary, () => runTodoTemplateProposeTool(context, args))
    case 'pa_join_channel':
      return wrapTool(inputSummary, () => runPersonalAssistantJoinChannelTool(context, args))
    // Dashboards. Grantable to any agent (not PA-only), so the gate is the
    // agent's tool policy; each call runs the same service function the REST
    // route runs and inherits its authorization.
    case 'dashboard_list':
    case 'dashboard_create':
    case 'dashboard_source_list':
    case 'dashboard_source_probe':
    case 'dashboard_source_create':
    case 'dashboard_source_import':
    case 'dashboard_source_set_credential':
    case 'dashboard_widget_add':
    case 'dashboard_widget_update':
    case 'dashboard_widget_move':
    case 'dashboard_widget_remove':
    case 'dashboard_presentation_update':
    case 'dashboard_read':
    case 'dashboard_present':
    case 'dashboard_widget_post':
      return wrapTool(inputSummary, async () => {
        const dashboard = dependencies.dashboard ?? DEFAULT_BUILTIN_TOOL_DEPENDENCIES.dashboard
        const services = await dashboard.resolveServices(context.prisma)
        return dashboard.runTool(toolName, context, args, services)
      })
    case 'web_search': {
      const count = coercePositiveInteger(args.count)
      const page = coercePositiveInteger(args.page)
      return wrapTool(inputSummary, () =>
        runWebSearchTool(context, String(args.query ?? ''), {
          ...(count === undefined ? {} : { count }),
          ...(page === undefined ? {} : { page }),
          present: args.present === true,
        }),
      )
    }
    case 'web_fetch':
      return wrapTool(inputSummary, () => runWebFetchTool(String(args.url ?? '')))
    case 'schedule_task':
      return wrapTool(inputSummary, () =>
        runScheduleTaskTool(context, {
          instructions: args.instructions,
          name: args.name,
          schedule: args.schedule,
          target: args.target,
        }),
      )
    case 'list_scheduled_tasks':
      return wrapTool(inputSummary, () => runListScheduledTasksTool(context))
    case 'cancel_scheduled_task':
      return wrapTool(inputSummary, () =>
        runCancelScheduledTaskTool(context, { id: args.id, name: args.name }),
      )
    case 'message_edit':
      return wrapTool(inputSummary, () =>
        runMessageEditTool(context, {
          content: String(args.content ?? ''),
          messageId: String(args.messageId ?? ''),
        }),
      )
    case 'message_delete':
      return wrapTool(inputSummary, () =>
        runMessageDeleteTool(context, {
          messageId: String(args.messageId ?? ''),
        }),
      )
    case 'react':
      return wrapTool(inputSummary, () =>
        runReactTool(context, {
          emoji: String(args.emoji ?? ''),
          messageId: String(args.messageId ?? ''),
          ...(args.remove === true ? { remove: true } : {}),
        }),
      )
    case 'attachment_upload':
      return wrapTool(inputSummary, () =>
        runAttachmentUploadTool(context, {
          contentBase64:
            typeof args.contentBase64 === 'string' ? args.contentBase64 : undefined,
          filename: typeof args.filename === 'string' ? args.filename : undefined,
          mime: typeof args.mime === 'string' ? args.mime : undefined,
        }),
      )
    case 'attachment_list':
      return wrapTool(inputSummary, () =>
        runAttachmentListTool(context, {
          channelId: typeof args.channelId === 'string' ? args.channelId : undefined,
          limit: args.limit,
          threadId: typeof args.threadId === 'string' ? args.threadId : undefined,
        }),
      )
    case 'attachment_read':
      return wrapTool(inputSummary, () =>
        runAttachmentReadTool(context, {
          id: typeof args.id === 'string' ? args.id : undefined,
        }),
      )
    case 'document_read':
      return wrapTool(inputSummary, () => runDocumentReadTool(String(args.query ?? '')))
    case 'spawn_subtask':
      return wrapTool(inputSummary, () =>
        runSpawnSubtaskTool(context, {
          role: args.role,
          task: args.task,
        }),
      )
    case 'deep_water_run_update':
      return wrapTool(inputSummary, () => runDeepWaterRunUpdateTool(context, args))
    case 'comms_connect_card':
      return wrapTool(inputSummary, () => runCommsConnectCardTool(context, args))
    case 'meeting_link_create':
      return wrapTool(inputSummary, () => runMeetingLinkCreateTool(context, args))
    case 'call_start':
      return wrapTool(inputSummary, () => runCallStartTool(context, args))
    default:
      return { inputSummary, output: 'Unknown tool: ' + toolName, success: false }
  }
}

export const executeBuiltinTool = async (
  toolName: string,
  args: Record<string, unknown>,
  context: BuiltinToolRuntimeContext,
  stubbedIds: ReadonlySet<string> = new Set(),
  dependencies: BuiltinToolDependencies = DEFAULT_BUILTIN_TOOL_DEPENDENCIES,
): Promise<AgenticToolResult> => {
  // A ticket-work run has no person behind it; tools that act for one refuse.
  const refusal = ticketWorkToolRefusal(toolName, context.actorContext)
    ?? ticketWorkHostOutputRefusal(toolName, context)
  if (refusal) return { inputSummary: summarizeToolInput(args), output: refusal, success: false }
  // Correct a model's double-encoded object/array arguments before dispatch, so
  // one rule covers every builtin instead of each tool learning it separately.
  const result = await executeBuiltinToolUncorrected(
    toolName,
    coerceJsonEncodedToolArguments(toolName, args),
    context,
    dependencies,
  )
  return appendStubbedBuiltinSchema(
    toolName,
    result,
    stubbedIds,
    BUILTIN_TOOL_DEFINITIONS,
  )
}
