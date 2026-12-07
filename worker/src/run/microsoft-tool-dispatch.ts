import type { AgenticToolResult, BuiltinToolRuntimeContext } from './tool-types.js'
import { wrapTool } from './tool-util.js'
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
import {
  runM365AccountsListTool,
  runM365AttachmentReadTool,
  runM365AttachmentSaveTool,
  runM365ComposeTool,
  runM365FoldersListTool,
  runM365OrganiseTool,
  runM365SearchTool,
  runM365SendTool,
  runM365ThreadReadTool,
} from './pa-tools/m365-mail-tools.js'

type Handler = (context: BuiltinToolRuntimeContext, args: Record<string, unknown>) =>
  Promise<import('./tool-types.js').ToolExecutionResult>

/**
 * The Microsoft 365 family: every tool acts on the requesting person's own
 * Microsoft connection through `microsoftCredentialFor`. Keyed by the ids in
 * `@nessie/runtime`'s `MICROSOFT_TOOL_DEFINITIONS`.
 */
const HANDLERS: Readonly<Record<string, Handler>> = {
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
  m365_accounts_list: runM365AccountsListTool,
  m365_folders_list: runM365FoldersListTool,
  m365_search: runM365SearchTool,
  m365_thread_read: runM365ThreadReadTool,
  m365_attachment_read: runM365AttachmentReadTool,
  m365_attachment_save: runM365AttachmentSaveTool,
  m365_organise: runM365OrganiseTool,
  m365_compose: runM365ComposeTool,
  m365_send: runM365SendTool,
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
