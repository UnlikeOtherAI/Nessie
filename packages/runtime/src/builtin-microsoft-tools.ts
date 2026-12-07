import type { BuiltinToolDefinition } from './builtin-tools-types.js'

/**
 * Microsoft 365 tools: Outlook Mail, Teams, OneDrive, SharePoint and Excel,
 * on the requesting person's own Microsoft connection. Outlook Calendar is
 * served by the unified `calendar_*` tools (docs/standards/microsoft-calendar.md).
 *
 * Every one carries `requiresExplicitGrant`, so an owner grants them per agent
 * and a custom agent reaches them exactly as the Personal Assistant does. Each
 * declares the `microsoftCapability` the shared credential chokepoint checks
 * before Graph is called, and every mail tool also enforces a per-mailbox
 * `MailboxAgentAccess` grant. Every read feeds the run's disclosure sink.
 * Teams, Excel, and `m365_send` carry `requiresApproval`: the person approves
 * each send/mutation before it commits.
 * A Teams meeting link is `meeting_link_create` with `microsoft_teams`, the
 * calls flow's own tool, not a second one here.
 */

export const M365_ACCOUNTS_LIST_TOOL_ID = 'm365_accounts_list'
export const M365_FOLDERS_LIST_TOOL_ID = 'm365_folders_list'
export const M365_SEARCH_TOOL_ID = 'm365_search'
export const M365_THREAD_READ_TOOL_ID = 'm365_thread_read'
export const M365_ATTACHMENT_READ_TOOL_ID = 'm365_attachment_read'
export const M365_ATTACHMENT_SAVE_TOOL_ID = 'm365_attachment_save'
export const M365_ORGANISE_TOOL_ID = 'm365_organise'
export const M365_COMPOSE_TOOL_ID = 'm365_compose'
export const M365_SEND_TOOL_ID = 'm365_send'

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

const forwardedMailAttachments = {
  type: 'array' as const,
  maxItems: 10,
  description: 'Existing attachments forwarded from entitled mail messages (up to 10 combined with other files).',
  items: {
    type: 'object' as const,
    properties: {
      source: { enum: ['gmail', 'mailbox', 'microsoft'], type: 'string' },
      accountId: { description: 'Authorized account UUID holding the source message.', type: 'string' },
      threadId: { description: 'Provider thread reference (or IMAP folder UID string).', type: 'string' },
      messageId: { description: 'Source message id (or IMAP UID string).', type: 'string' },
      attachmentIndex: { description: '0-based attachment index from reading the source message.', type: 'number' },
      folder: { description: 'Optional IMAP folder for connected mailboxes.', type: 'string' },
    },
    required: ['source', 'accountId', 'threadId', 'messageId', 'attachmentIndex'],
  },
}

const mailDocumentIds = {
  type: 'array' as const,
  maxItems: 10,
  items: { type: 'string' as const },
  description: 'Accessible Nessie Documents page IDs to attach (25 MiB combined total).',
}

const saveAttachmentToDocs = {
  type: 'object' as const,
  description: 'Optional writable Documents destination (`spaceId`, `parentPageId?`, `title?`, `confirmSharedSpace?`).',
  properties: {
    spaceId: { type: 'string', description: 'Target Documents space UUID in the selected team.' },
    parentPageId: { type: 'string', description: 'Optional parent page UUID inside that space.' },
    title: { type: 'string', description: 'Optional document title; defaults to filename.' },
    confirmSharedSpace: { type: 'boolean', description: 'Set true only after confirming shared-space disclosure with the owner.' },
  },
  required: ['spaceId'],
}

const addressList = (description: string) => ({
  type: 'array' as const,
  items: { type: 'string' as const },
  description,
})

const mailAction = (
  definition: Omit<BuiltinToolDefinition, 'requiresExplicitGrant' | 'safe'>,
): BuiltinToolDefinition => ({ ...definition, requiresExplicitGrant: true, safe: false })

export const MICROSOFT_TOOL_DEFINITIONS: BuiltinToolDefinition[] = [
  read({
    id: M365_ACCOUNTS_LIST_TOOL_ID,
    microsoftCapability: 'mail.read',
    category: 'email-calendar',
    label: 'List Microsoft 365 Accounts',
    summary: 'List Microsoft 365 mail accounts granted to this agent.',
    description:
      'List Microsoft 365 / Outlook mail accounts granted to this agent and viewer in the selected team, '
      + 'with id, address, label, scope, status, and compose/send capability.',
    parameters: { type: 'object', properties: {} },
  }),
  read({
    id: M365_FOLDERS_LIST_TOOL_ID,
    microsoftCapability: 'mail.read',
    category: 'email-calendar',
    label: 'List Microsoft 365 Folders',
    summary: 'List folders and unread counts in a Microsoft 365 mailbox.',
    description:
      'List normalized folders and unread counts (INBOX, Sent, Archive, Trash, custom folders) in an '
      + 'authorized Microsoft 365 mailbox.',
    parameters: {
      type: 'object',
      properties: { accountId: { type: 'string', description: 'Authorized Microsoft 365 account id.' } },
    },
  }),
  read({
    id: M365_SEARCH_TOOL_ID,
    microsoftCapability: 'mail.read',
    category: 'email-calendar',
    label: 'Search Microsoft 365 Mail',
    summary: 'Search threads in a Microsoft 365 mailbox.',
    description:
      'Search conversation threads in an authorized Microsoft 365 mailbox with optional folder, query, '
      + 'sender, recipient, subject, date bounds, unreadOnly, flaggedOnly, and hasAttachment filters.',
    parameters: {
      type: 'object',
      properties: {
        accountId: { type: 'string', description: 'Authorized Microsoft 365 account id.' },
        folder: { type: 'string', description: 'Folder id or well-known name (default inbox).' },
        query: { type: 'string', description: 'Search query text.' },
        from: { type: 'string', description: 'Filter by sender name or address.' },
        to: { type: 'string', description: 'Filter by recipient address.' },
        subject: { type: 'string', description: 'Filter by subject text.' },
        since: { type: 'string', description: 'Only mail on or after YYYY-MM-DD.' },
        before: { type: 'string', description: 'Only mail strictly before YYYY-MM-DD.' },
        unreadOnly: { type: 'boolean', description: 'Only unread threads.' },
        flaggedOnly: { type: 'boolean', description: 'Only flagged threads.' },
        hasAttachment: { type: 'boolean', description: 'Only threads with attachments.' },
        maxResults: maxResults(15, 50),
      },
    },
  }),
  read({
    id: M365_THREAD_READ_TOOL_ID,
    microsoftCapability: 'mail.read',
    category: 'email-calendar',
    label: 'Read Microsoft 365 Thread',
    summary: 'Read a Microsoft 365 email conversation in full.',
    description:
      'Read messages in an authorized Microsoft 365 conversation in full, including attachment index, '
      + 'filename, contentType, sizeBytes, .ics calendarInvite summary, and deliveryReport.',
    parameters: {
      type: 'object',
      properties: {
        accountId: { type: 'string', description: 'Authorized Microsoft 365 account id.' },
        threadId: { type: 'string', description: 'Microsoft 365 conversationId from m365_search.' },
        folder: { type: 'string', description: 'Optional folder reference.' },
      },
      required: ['threadId'],
    },
  }),
  read({
    id: M365_ATTACHMENT_READ_TOOL_ID,
    microsoftCapability: 'mail.read',
    category: 'email-calendar',
    label: 'Read Microsoft 365 Attachment',
    summary: 'Read text or PDF pages from a Microsoft 365 email attachment.',
    description:
      'Read bounded UTF-8 text, Office document text, or PDF text page-by-page from a Microsoft 365 '
      + 'email attachment without storing bytes in Nessie.',
    parameters: {
      type: 'object',
      properties: {
        accountId: { type: 'string', description: 'Authorized Microsoft 365 account id.' },
        threadId: { type: 'string', description: 'Conversation threadId from m365_search or m365_thread_read.' },
        messageId: { type: 'string', description: 'Message id inside the conversation.' },
        attachmentIndex: { type: 'number', description: '0-based attachment index from m365_thread_read.' },
        ...textRange,
      },
      required: ['threadId', 'messageId', 'attachmentIndex'],
    },
  }),
  mailAction({
    id: M365_ATTACHMENT_SAVE_TOOL_ID,
    microsoftCapability: 'mail.read',
    category: 'email-calendar',
    label: 'Save Microsoft 365 Attachment',
    summary: 'Save a Microsoft 365 email attachment to files or Documents.',
    description:
      'Save a Microsoft 365 email attachment (up to 25 MiB) to FileService (`attachmentId`) or optionally '
      + 'straight into a permitted Nessie Documents space/folder (`saveToDocs`), enforcing personal-mail '
      + 'confirmation before saving into a shared space.',
    parameters: {
      type: 'object',
      properties: {
        accountId: { type: 'string', description: 'Authorized Microsoft 365 account id.' },
        threadId: { type: 'string', description: 'Conversation threadId.' },
        messageId: { type: 'string', description: 'Message id holding the attachment.' },
        attachmentIndex: { type: 'number', description: '0-based attachment index from m365_thread_read.' },
        saveToDocs: saveAttachmentToDocs,
      },
      required: ['threadId', 'messageId', 'attachmentIndex'],
    },
  }),
  mailAction({
    id: M365_ORGANISE_TOOL_ID,
    microsoftCapability: 'mail.write',
    category: 'email-calendar',
    label: 'Organise Microsoft 365 Mail',
    summary: 'Mark read, flag, archive, move, or trash Microsoft 365 threads.',
    description:
      'Organise one or more Microsoft 365 threads: markRead (true/false), flagged (true/false), archive, '
      + 'move to Trash (recoverable), or moveToFolder.',
    parameters: {
      type: 'object',
      properties: {
        accountId: { type: 'string', description: 'Authorized Microsoft 365 account id.' },
        threadIds: { type: 'array', items: { type: 'string' }, maxItems: 25, description: 'Conversation threadIds from m365_search.' },
        markRead: { type: 'boolean', description: 'true marks read; false marks unread.' },
        flagged: { type: 'boolean', description: 'true flags; false clears flag.' },
        archive: { type: 'boolean', description: 'true archives the threads.' },
        trash: { type: 'boolean', description: 'true moves the threads to Deleted Items.' },
        moveToFolder: { type: 'string', description: 'Destination folder id from m365_folders_list.' },
      },
      required: ['threadIds'],
    },
  }),
  mailAction({
    id: M365_COMPOSE_TOOL_ID,
    microsoftCapability: 'mail.write',
    category: 'email-calendar',
    label: 'Draft Microsoft 365 Email',
    summary: 'Create a Microsoft 365 draft and post a review card in chat.',
    description:
      'Create or update a persistent Microsoft 365 Outlook draft with rich Markdown (or plain text), '
      + 'attachmentIds, documentIds, and forwardedAttachments, and leave a restricted review card/doorway '
      + 'in chat (`/channels/inbox/mail/microsoft/...`). Does NOT send.',
    parameters: {
      type: 'object',
      properties: {
        accountId: { type: 'string', description: 'Authorized Microsoft 365 account id.' },
        draftId: { type: 'string', description: 'Existing draft id to revise instead of creating a new draft.' },
        to: addressList('Recipient email addresses.'),
        cc: addressList('CC recipient addresses.'),
        bcc: addressList('BCC recipient addresses.'),
        subject: { type: 'string', description: 'Subject line.' },
        body: { type: 'string', description: 'Message body in Markdown or plain text.' },
        format: { type: 'string', enum: ['plain', 'rich'], description: 'rich (Markdown rendered to HTML, default) or plain.' },
        replyToThreadId: { type: 'string', description: 'Microsoft 365 conversationId to associate the reply with.' },
        inReplyTo: { type: 'string', description: 'RFC Message-ID being replied to.' },
        references: addressList('RFC References Message-ID list.'),
        attachmentIds: { type: 'array', maxItems: 10, items: { type: 'string' }, description: 'Stored file IDs to attach (up to 10 combined, 25 MiB).' },
        documentIds: mailDocumentIds,
        forwardedAttachments: forwardedMailAttachments,
      },
      required: ['to', 'subject', 'body'],
    },
  }),
  write({
    id: M365_SEND_TOOL_ID,
    microsoftCapability: 'mail.send',
    category: 'email-calendar',
    label: 'Send Microsoft 365 Email',
    summary: 'Send a Microsoft 365 email draft as the requesting person.',
    description:
      'Send a prepared Microsoft 365 draft (`draftId`) or exact compose payload (`to`, `subject`, `body`, '
      + 'optional `documentIds`/`forwardedAttachments`) as the requesting person. Every send requires '
      + 'explicit human approval of the exact email; standing permissions never waive email send review.',
    parameters: {
      type: 'object',
      properties: {
        accountId: { type: 'string', description: 'Authorized Microsoft 365 account id.' },
        draftId: { type: 'string', description: 'Prepared draftId from m365_compose.' },
        expectedFingerprint: { type: 'string', description: 'Optional content fingerprint returned by m365_compose.' },
        to: addressList('Recipient email addresses (when sending directly without draftId).'),
        cc: addressList('CC recipient addresses.'),
        bcc: addressList('BCC recipient addresses.'),
        subject: { type: 'string', description: 'Subject line (when sending directly without draftId).' },
        body: { type: 'string', description: 'Message body in Markdown or plain text.' },
        format: { type: 'string', enum: ['plain', 'rich'], description: 'rich (Markdown rendered to HTML, default) or plain.' },
        replyToThreadId: { type: 'string', description: 'Microsoft 365 conversationId for replies.' },
        inReplyTo: { type: 'string', description: 'RFC Message-ID being replied to.' },
        attachmentIds: { type: 'array', maxItems: 10, items: { type: 'string' }, description: 'Stored file IDs to attach.' },
        documentIds: mailDocumentIds,
        forwardedAttachments: forwardedMailAttachments,
      },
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
