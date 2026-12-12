import type { BuiltinToolDefinition } from './builtin-tools-types.js'
import {
  msAddressList as addressList,
  msMaxResults as maxResults,
  msRead as read,
  msTextRange as textRange,
  msWrite as write,
} from './builtin-microsoft-tool-helpers.js'

export const M365_ACCOUNTS_LIST_TOOL_ID = 'm365_accounts_list'
export const M365_FOLDERS_LIST_TOOL_ID = 'm365_folders_list'
export const M365_SEARCH_TOOL_ID = 'm365_search'
export const M365_THREAD_READ_TOOL_ID = 'm365_thread_read'
export const M365_ATTACHMENT_READ_TOOL_ID = 'm365_attachment_read'
export const M365_ATTACHMENT_SAVE_TOOL_ID = 'm365_attachment_save'
export const M365_ORGANISE_TOOL_ID = 'm365_organise'
export const M365_COMPOSE_TOOL_ID = 'm365_compose'
export const M365_SEND_TOOL_ID = 'm365_send'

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

const mailAction = (
  definition: Omit<BuiltinToolDefinition, 'requiresExplicitGrant' | 'safe'>,
): BuiltinToolDefinition => ({ ...definition, requiresExplicitGrant: true, safe: false })

export const MICROSOFT_MAIL_TOOL_DEFINITIONS: BuiltinToolDefinition[] = [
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
]
