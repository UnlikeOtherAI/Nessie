import type { BuiltinToolDefinition } from './builtin-tools-types.js'

/**
 * Microsoft 365 tools: Outlook Calendar, Teams, OneDrive, SharePoint and
 * Excel, on the requesting person's own Microsoft connection.
 *
 * Every one carries `requiresExplicitGrant`, so an owner grants them per agent
 * and a custom agent reaches them exactly as the Personal Assistant does. Each
 * declares the `microsoftCapability` the shared credential chokepoint checks
 * before Graph is called, and every read feeds the run's disclosure sink. The
 * writes carry `requiresApproval`: the person approves the exact call, and the
 * approved arguments are the ones that run (docs/standards/microsoft-365.md).
 * A Teams meeting link is `meeting_link_create` with `microsoft_teams`, the
 * calls flow's own tool, not a second one here.
 */

const range = (what: string) => ({ type: 'string' as const, description: what })
const maxResults = (fallback: number, max: number) => ({
  type: 'number' as const,
  description: `How many to return (1–${max}, default ${fallback}).`,
})
const textRange = {
  offset: { type: 'number', description: 'Character offset to continue a long file from (default 0).' },
  limit: { type: 'number', description: 'Characters to return (1–12000, default 8000).' },
}
const cellRows = (what: string) => ({
  type: 'array' as const,
  description: `${what} Every row has the same number of cells; a cell is text, a number, true/false or null.`,
  items: { type: 'array' as const, items: {} },
})

const read = (
  definition: Omit<BuiltinToolDefinition, 'requiresExplicitGrant' | 'safe'>,
): BuiltinToolDefinition => ({ ...definition, requiresExplicitGrant: true, safe: true })

const write = (
  definition: Omit<BuiltinToolDefinition, 'requiresExplicitGrant' | 'safe' | 'requiresApproval'>,
): BuiltinToolDefinition => ({ ...definition, requiresExplicitGrant: true, requiresApproval: true, safe: false })

export const MICROSOFT_TOOL_DEFINITIONS: BuiltinToolDefinition[] = [
  read({
    id: 'outlook_calendar_events_list',
    microsoftCapability: 'outlook.calendar.read',
    category: 'email-calendar',
    label: 'Read Outlook Calendar',
    summary: "List the requesting person's Outlook events in a time range.",
    description: 'List the requesting person’s Outlook Calendar events between two times, with title, time, '
      + 'place, organiser, attendees and Teams link. Times are ISO 8601 with a zone; answers are in UTC.',
    parameters: {
      type: 'object',
      properties: {
        start: range('Range start, ISO 8601 with Z or an offset.'),
        end: range('Range end, ISO 8601 with Z or an offset. At most 62 days after start.'),
        maxResults: maxResults(50, 100),
      },
      required: ['start', 'end'],
    },
  }),
  read({
    id: 'outlook_calendar_event_read',
    microsoftCapability: 'outlook.calendar.read',
    category: 'email-calendar',
    label: 'Read Outlook Event',
    summary: 'Read one Outlook event in full, with its notes.',
    description: 'Read one Outlook Calendar event in full, including its notes as text. Use an eventId from '
      + 'outlook_calendar_events_list.',
    parameters: {
      type: 'object',
      properties: { eventId: { type: 'string', description: 'Outlook event id.' } },
      required: ['eventId'],
    },
  }),
  read({
    id: 'outlook_calendar_free_times',
    microsoftCapability: 'outlook.calendar.read',
    category: 'email-calendar',
    label: 'Outlook Free Times',
    summary: 'See when the requesting person and people in their organisation are busy.',
    description: 'Busy times for the requesting person and the colleagues you name, between two times. Only '
      + 'statuses and times come back, never titles or places. Work or school accounts only.',
    parameters: {
      type: 'object',
      properties: {
        start: range('Range start, ISO 8601 with Z or an offset.'),
        end: range('Range end, ISO 8601 with Z or an offset. At most 31 days after start.'),
        attendees: { type: 'array', items: { type: 'string' }, description: 'Colleagues’ email addresses (up to 20).' },
        intervalMinutes: { type: 'number', description: 'Slot length in minutes (5–1440, default 30).' },
      },
      required: ['start', 'end'],
    },
  }),
  write({
    id: 'outlook_calendar_event_create',
    microsoftCapability: 'outlook.calendar.write',
    category: 'email-calendar',
    label: 'Create Outlook Event',
    summary: "Create an event in the requesting person's Outlook calendar.",
    description: 'Create an Outlook Calendar event as the requesting person. Outlook emails an invitation to '
      + 'each attendee. The person approves this exact event before it is created.',
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Event title.' },
        start: range('Start, ISO 8601 with Z or an offset.'),
        end: range('End, ISO 8601 with Z or an offset.'),
        description: { type: 'string', description: 'Notes, plain text.' },
        location: { type: 'string', description: 'Where it happens.' },
        attendees: { type: 'array', items: { type: 'string' }, description: 'Guests’ email addresses (up to 100).' },
        addTeamsMeeting: { type: 'boolean', description: 'Add a Teams meeting to the event (work or school accounts).' },
      },
      required: ['title', 'start', 'end'],
    },
  }),
  read({
    id: 'teams_chats_list',
    microsoftCapability: 'teams.chats.read',
    category: 'email-calendar',
    label: 'List Teams Chats',
    summary: "List the requesting person's Teams chats.",
    description: 'List the requesting person’s Microsoft Teams chats, most recent first, with topic and members.',
    parameters: { type: 'object', properties: { maxResults: maxResults(20, 50) } },
  }),
  read({
    id: 'teams_chat_messages_read',
    microsoftCapability: 'teams.chats.read',
    category: 'email-calendar',
    label: 'Read Teams Chat',
    summary: 'Read the recent messages in one Teams chat.',
    description: 'Read the most recent messages in one Teams chat, newest first. Use a chatId from teams_chats_list.',
    parameters: {
      type: 'object',
      properties: { chatId: { type: 'string', description: 'Teams chat id.' }, maxResults: maxResults(20, 50) },
      required: ['chatId'],
    },
  }),
  read({
    id: 'teams_teams_list',
    microsoftCapability: 'teams.teams.read',
    category: 'email-calendar',
    label: 'List Teams',
    summary: 'List the Teams teams the requesting person belongs to.',
    description: 'List the Microsoft Teams teams the requesting person belongs to. Then teams_channels_list '
      + 'gives a team’s channels.',
    parameters: { type: 'object', properties: {} },
  }),
  read({
    id: 'teams_channels_list',
    microsoftCapability: 'teams.teams.read',
    category: 'email-calendar',
    label: 'List Teams Channels',
    summary: "List one team's channels.",
    description: 'List the channels of one Teams team the requesting person belongs to.',
    parameters: {
      type: 'object',
      properties: { teamId: { type: 'string', description: 'Team id from teams_teams_list.' } },
      required: ['teamId'],
    },
  }),
  read({
    id: 'teams_channel_messages_read',
    microsoftCapability: 'teams.channels.read',
    category: 'email-calendar',
    label: 'Read Teams Channel',
    summary: 'Read the recent messages in one Teams channel.',
    description: 'Read the most recent top-level messages in one Teams channel, newest first.',
    parameters: {
      type: 'object',
      properties: {
        teamId: { type: 'string', description: 'Team id from teams_teams_list.' },
        channelId: { type: 'string', description: 'Channel id from teams_channels_list.' },
        maxResults: maxResults(20, 50),
      },
      required: ['teamId', 'channelId'],
    },
  }),
  write({
    id: 'teams_chat_message_send',
    microsoftCapability: 'teams.chats.send',
    category: 'email-calendar',
    label: 'Send Teams Chat Message',
    summary: 'Send a message as the requesting person in a Teams chat.',
    description: 'Send a plain-text message as the requesting person in one Teams chat. The person approves '
      + 'this exact message before it is sent.',
    parameters: {
      type: 'object',
      properties: {
        chatId: { type: 'string', description: 'Teams chat id from teams_chats_list.' },
        text: { type: 'string', description: 'The message, plain text.' },
      },
      required: ['chatId', 'text'],
    },
  }),
  write({
    id: 'teams_channel_message_send',
    microsoftCapability: 'teams.channels.send',
    category: 'email-calendar',
    label: 'Post in Teams Channel',
    summary: 'Post a message as the requesting person in a Teams channel.',
    description: 'Post a plain-text message as the requesting person in one Teams channel. The person approves '
      + 'this exact message before it is posted.',
    parameters: {
      type: 'object',
      properties: {
        teamId: { type: 'string', description: 'Team id from teams_teams_list.' },
        channelId: { type: 'string', description: 'Channel id from teams_channels_list.' },
        text: { type: 'string', description: 'The message, plain text.' },
        subject: { type: 'string', description: 'Optional subject line for a new channel post.' },
      },
      required: ['teamId', 'channelId', 'text'],
    },
  }),
  read({
    id: 'onedrive_search',
    microsoftCapability: 'onedrive.read',
    category: 'files',
    label: 'Search OneDrive',
    summary: "Search the requesting person's OneDrive.",
    description: 'Search the requesting person’s OneDrive by file name and content. Answers each file’s itemId '
      + 'for onedrive_file_read or excel_range_read.',
    parameters: {
      type: 'object',
      properties: { query: { type: 'string', description: 'Words to search for.' }, maxResults: maxResults(20, 50) },
      required: ['query'],
    },
  }),
  read({
    id: 'onedrive_list',
    microsoftCapability: 'onedrive.read',
    category: 'files',
    label: 'List OneDrive Folder',
    summary: "List a folder in the requesting person's OneDrive.",
    description: 'List the files and folders in one OneDrive folder; the top of the OneDrive when no folder is named.',
    parameters: {
      type: 'object',
      properties: { folderId: { type: 'string', description: 'Folder itemId. Omit for the top level.' },
        maxResults: maxResults(50, 200) },
    },
  }),
  read({
    id: 'onedrive_file_read',
    microsoftCapability: 'onedrive.read',
    category: 'files',
    label: 'Read OneDrive File',
    summary: 'Read one OneDrive file as text.',
    description: 'Read one file from the requesting person’s OneDrive as text: documents, PDFs, spreadsheets '
      + 'and plain text, a bounded range at a time. Nothing is stored.',
    parameters: {
      type: 'object',
      properties: { itemId: { type: 'string', description: 'File itemId.' }, ...textRange },
      required: ['itemId'],
    },
  }),
  read({
    id: 'sharepoint_sites_search',
    microsoftCapability: 'sharepoint.read',
    category: 'files',
    label: 'Find SharePoint Sites',
    summary: 'Find SharePoint sites the requesting person can open.',
    description: 'Find SharePoint sites the requesting person can open, by name. Then sharepoint_libraries_list '
      + 'gives a site’s document libraries.',
    parameters: {
      type: 'object',
      properties: { query: { type: 'string', description: 'Words in the site’s name.' }, maxResults: maxResults(20, 50) },
      required: ['query'],
    },
  }),
  read({
    id: 'sharepoint_libraries_list',
    microsoftCapability: 'sharepoint.read',
    category: 'files',
    label: 'List SharePoint Libraries',
    summary: "List one SharePoint site's document libraries.",
    description: 'List the document libraries of one SharePoint site. Each answers a driveId for '
      + 'sharepoint_library_list and sharepoint_file_read.',
    parameters: {
      type: 'object',
      properties: { siteId: { type: 'string', description: 'Site id from sharepoint_sites_search.' } },
      required: ['siteId'],
    },
  }),
  read({
    id: 'sharepoint_library_list',
    microsoftCapability: 'sharepoint.read',
    category: 'files',
    label: 'List SharePoint Folder',
    summary: 'List a folder in a SharePoint document library.',
    description: 'List the files and folders in one folder of a SharePoint document library; its top level '
      + 'when no folder is named.',
    parameters: {
      type: 'object',
      properties: {
        driveId: { type: 'string', description: 'Library driveId from sharepoint_libraries_list.' },
        folderId: { type: 'string', description: 'Folder itemId. Omit for the top level.' },
        maxResults: maxResults(50, 200),
      },
      required: ['driveId'],
    },
  }),
  read({
    id: 'sharepoint_file_read',
    microsoftCapability: 'sharepoint.read',
    category: 'files',
    label: 'Read SharePoint File',
    summary: 'Read one SharePoint file as text.',
    description: 'Read one file from a SharePoint document library as text, a bounded range at a time. '
      + 'Nothing is stored.',
    parameters: {
      type: 'object',
      properties: {
        driveId: { type: 'string', description: 'Library driveId.' },
        itemId: { type: 'string', description: 'File itemId.' },
        ...textRange,
      },
      required: ['driveId', 'itemId'],
    },
  }),
  read({
    id: 'excel_range_read',
    // A SharePoint workbook (one named by driveId) needs sharepoint.read instead.
    microsoftCapability: 'onedrive.read',
    category: 'spreadsheets',
    label: 'Read Excel Range',
    summary: 'Read cells from an Excel workbook in OneDrive or SharePoint.',
    description: 'Read a range of cells from one worksheet of an Excel workbook: in the requesting person’s '
      + 'OneDrive, or in a SharePoint library when driveId is given. Work or school accounts only.',
    parameters: {
      type: 'object',
      properties: {
        itemId: { type: 'string', description: 'Workbook itemId from onedrive_search or a library listing.' },
        driveId: { type: 'string', description: 'SharePoint library driveId. Omit for OneDrive.' },
        worksheet: { type: 'string', description: 'Worksheet name.' },
        range: range('Cells in A1 style without the sheet, e.g. A1:D20 (at most 5,000 cells).'),
      },
      required: ['itemId', 'worksheet', 'range'],
    },
  }),
  write({
    id: 'excel_rows_append',
    microsoftCapability: 'excel.write',
    category: 'spreadsheets',
    label: 'Add Excel Rows',
    summary: 'Add rows to an Excel workbook in OneDrive.',
    description: 'Add rows to the end of a table, or under the last used row of a worksheet, in an Excel '
      + 'workbook in the requesting person’s OneDrive. The person approves these exact rows first.',
    parameters: {
      type: 'object',
      properties: {
        itemId: { type: 'string', description: 'Workbook itemId from onedrive_search.' },
        worksheet: { type: 'string', description: 'Worksheet name, when the rows go under its used range.' },
        table: { type: 'string', description: 'Table name, when the rows go at the end of a table.' },
        rows: cellRows('The rows to add (at most 500 rows, 5,000 cells).'),
      },
      required: ['itemId', 'rows'],
    },
  }),
  write({
    id: 'excel_range_update',
    microsoftCapability: 'excel.write',
    category: 'spreadsheets',
    label: 'Update Excel Range',
    summary: 'Write cells in an Excel workbook in OneDrive.',
    description: 'Write values into a range of cells in an Excel workbook in the requesting person’s OneDrive. '
      + 'The values must fill the range exactly. The person approves these exact values first.',
    parameters: {
      type: 'object',
      properties: {
        itemId: { type: 'string', description: 'Workbook itemId from onedrive_search.' },
        worksheet: { type: 'string', description: 'Worksheet name.' },
        range: range('Cells in A1 style without the sheet, e.g. B2:C4.'),
        values: cellRows('The values, row by row, matching the range’s size.'),
      },
      required: ['itemId', 'worksheet', 'range', 'values'],
    },
  }),
]
