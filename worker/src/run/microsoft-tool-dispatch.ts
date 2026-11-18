import type { AgenticToolResult, BuiltinToolRuntimeContext } from './tool-types.js'
import { wrapTool } from './tool-util.js'
import {
  runOutlookEventCreateTool,
  runOutlookEventReadTool,
  runOutlookEventsListTool,
  runOutlookFreeTimesTool,
} from './pa-tools/outlook-calendar-tools.js'
import {
  runTeamsChannelReadTool,
  runTeamsChannelSendTool,
  runTeamsChannelsListTool,
  runTeamsChatReadTool,
  runTeamsChatSendTool,
  runTeamsChatsListTool,
  runTeamsTeamsListTool,
} from './pa-tools/teams-tools.js'
import {
  runOneDriveFileReadTool,
  runOneDriveListTool,
  runOneDriveSearchTool,
  runSharePointFileReadTool,
  runSharePointLibrariesListTool,
  runSharePointLibraryListTool,
  runSharePointSitesSearchTool,
} from './pa-tools/microsoft-file-tools.js'
import { runExcelRangeReadTool, runExcelRangeUpdateTool, runExcelRowsAppendTool } from './pa-tools/excel-tools.js'

type Handler = (context: BuiltinToolRuntimeContext, args: Record<string, unknown>) =>
  Promise<import('./tool-types.js').ToolExecutionResult>

/**
 * The Microsoft 365 family: every tool acts on the requesting person's own
 * Microsoft connection through `microsoftCredentialFor`. Keyed by the ids in
 * `@nessie/runtime`'s `MICROSOFT_TOOL_DEFINITIONS`.
 */
const HANDLERS: Readonly<Record<string, Handler>> = {
  outlook_calendar_events_list: runOutlookEventsListTool,
  outlook_calendar_event_read: runOutlookEventReadTool,
  outlook_calendar_free_times: runOutlookFreeTimesTool,
  outlook_calendar_event_create: runOutlookEventCreateTool,
  teams_chats_list: runTeamsChatsListTool,
  teams_chat_messages_read: runTeamsChatReadTool,
  teams_teams_list: runTeamsTeamsListTool,
  teams_channels_list: runTeamsChannelsListTool,
  teams_channel_messages_read: runTeamsChannelReadTool,
  teams_chat_message_send: runTeamsChatSendTool,
  teams_channel_message_send: runTeamsChannelSendTool,
  onedrive_search: runOneDriveSearchTool,
  onedrive_list: runOneDriveListTool,
  onedrive_file_read: runOneDriveFileReadTool,
  sharepoint_sites_search: runSharePointSitesSearchTool,
  sharepoint_libraries_list: runSharePointLibrariesListTool,
  sharepoint_library_list: runSharePointLibraryListTool,
  sharepoint_file_read: runSharePointFileReadTool,
  excel_range_read: runExcelRangeReadTool,
  excel_rows_append: runExcelRowsAppendTool,
  excel_range_update: runExcelRangeUpdateTool,
}

export const MICROSOFT_TOOL_HANDLER_IDS: readonly string[] = Object.keys(HANDLERS)

export const dispatchMicrosoftTool = (
  toolName: string,
  args: Record<string, unknown>,
  context: BuiltinToolRuntimeContext,
  inputSummary: string,
): Promise<AgenticToolResult> | null => {
  const handler = Object.hasOwn(HANDLERS, toolName) ? HANDLERS[toolName] : undefined
  return handler ? wrapTool(inputSummary, () => handler(context, args)) : null
}
