import type { BuiltinToolDefinition } from './builtin-tools-types.js'
import {
  GOOGLE_CALENDAR_TOOL_DEFINITIONS,
  googleAddressArray as addressArray,
} from './builtin-google-calendar-tools.js'

/**
 * Gmail and Calendar tools.
 *
 * Every one carries `requiresExplicitGrant`, so an owner grants the bundle per
 * agent and a custom agent reaches them exactly as the Personal Assistant does.
 * They act with the requesting person's own Google credential, resolved at the
 * shared chokepoint, and each read feeds the run's disclosure sink — an agent
 * answering from your inbox produces a reply restricted to you.
 *
 * The send tools additionally carry `requiresApproval`. That flag is
 * STRUCTURAL, declared here in code rather than left to a seeded `PolicyRule`,
 * because the policy evaluator's default verdict is `allow`: a data-driven gate
 * would simply be absent in any organization whose seed never ran.
 */

export const GMAIL_ACCOUNTS_LIST_TOOL_ID = 'gmail_accounts_list'
export const GMAIL_SEARCH_TOOL_ID = 'gmail_search'
export const GMAIL_THREAD_READ_TOOL_ID = 'gmail_thread_read'
export const GMAIL_MESSAGE_READ_TOOL_ID = 'gmail_message_read'
export const GMAIL_DRAFT_CREATE_TOOL_ID = 'gmail_draft_create'
export const GMAIL_DRAFT_UPDATE_TOOL_ID = 'gmail_draft_update'
export const GMAIL_DRAFT_SEND_TOOL_ID = 'gmail_draft_send'
export {
  CALENDAR_EVENT_CANCEL_TOOL_ID,
  CALENDAR_EVENT_CREATE_TOOL_ID,
  CALENDAR_EVENT_RESPOND_TOOL_ID,
  CALENDAR_EVENT_UPDATE_TOOL_ID,
  CALENDAR_EVENTS_LIST_TOOL_ID,
  CALENDAR_FREEBUSY_TOOL_ID,
  CALENDAR_LIST_TOOL_ID,
} from './builtin-google-calendar-tools.js'
export const GMAIL_LABELS_LIST_TOOL_ID = 'gmail_labels_list'
export const GMAIL_ORGANISE_TOOL_ID = 'gmail_organise'
export const GMAIL_ATTACHMENT_READ_TOOL_ID = 'gmail_attachment_read'
export const GMAIL_ATTACHMENT_SAVE_TOOL_ID = 'gmail_attachment_save'
export const CONTACTS_SEARCH_TOOL_ID = 'contacts_search'

const forwardedAttachmentsSchema = {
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

const documentIdsSchema = {
  type: 'array' as const,
  maxItems: 10,
  items: { type: 'string' as const },
  description: 'Accessible Nessie Documents page IDs to attach (25 MiB combined limit).',
}

export const GOOGLE_TOOL_DEFINITIONS: BuiltinToolDefinition[] = [
  {
    id: GMAIL_ACCOUNTS_LIST_TOOL_ID,
    googleCapability: 'gmail.read',
    category: 'email-calendar',
    summary: 'List Gmail accounts granted to this agent.',
    label: 'List Gmail Accounts',
    requiresExplicitGrant: true,
    safe: true,
    description:
      'List Gmail accounts connected for the requesting person and granted to this agent in the selected team, '
      + 'returning id, address, label, scope, status, and compose/send availability.',
    parameters: {
      type: 'object',
      properties: {},
    },
  },
  {
    id: GMAIL_SEARCH_TOOL_ID,
    googleCapability: 'gmail.read',
    category: 'email-calendar',
    summary: "Search the requesting person's email.",
    label: 'Search Email',
    requiresExplicitGrant: true,
    safe: true,
    description:
      'Search the requesting person’s Gmail and return matching threads with '
      + 'sender, subject, snippet and date. `query` accepts Gmail’s own search '
      + 'operators (from:, to:, subject:, has:attachment, newer_than:7d, '
      + 'is:unread), so prefer a precise query over fetching everything.',
    parameters: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'Gmail search query. Omit to list the most recent mail.',
        },
        maxResults: {
          type: 'number',
          description: 'How many threads to return (1–50, default 15).',
        },
      },
    },
  },
  {
    id: GMAIL_THREAD_READ_TOOL_ID,
    googleCapability: 'gmail.read',
    category: 'email-calendar',
    summary: 'Read every message in one email thread.',
    label: 'Read Email Thread',
    requiresExplicitGrant: true,
    safe: true,
    description:
      'Read the full text of every message in one Gmail thread, oldest first. '
      + 'Use after gmail_search to get the detail behind a result.',
    parameters: {
      type: 'object',
      properties: {
        threadId: { type: 'string', description: 'Gmail thread id.' },
      },
      required: ['threadId'],
    },
  },
  {
    id: GMAIL_MESSAGE_READ_TOOL_ID,
    googleCapability: 'gmail.read',
    category: 'email-calendar',
    summary: 'Read one email message in full.',
    label: 'Read Email',
    requiresExplicitGrant: true,
    safe: true,
    description: 'Read one Gmail message in full, including its attachment list.',
    parameters: {
      type: 'object',
      properties: {
        messageId: { type: 'string', description: 'Gmail message id.' },
      },
      required: ['messageId'],
    },
  },
  {
    id: GMAIL_DRAFT_CREATE_TOOL_ID,
    googleCapability: 'gmail.compose',
    category: 'email-calendar',
    summary: 'Compose an email draft and open it in the Mail review surface.',
    label: 'Draft Email',
    requiresExplicitGrant: true,
    safe: false,
    description:
      'Compose an email as the requesting person and leave a restricted Open '
      + 'Mail doorway in the chat. The live Mail surface shows recipients, '
      + 'subject and body and can send only through its existing approval path. '
      + 'This creates a real Gmail draft; it does NOT send. For a reply, pass '
      + 'both the Gmail thread id and RFC Message-ID from a Gmail read. '
      + 'For unattended mail arrivals, use mailbox_compose with source:"gmail" to suggest an unsent reply instead.',
    parameters: {
      type: 'object',
      properties: {
        accountId: { type: 'string', description: 'Optional authorized Gmail account id when more than one is connected.' },
        attachmentIds: { description: 'Stored file IDs to attach (up to 10 combined, 25 MiB total). Existing Gmail draft files are kept.',
          items: { type: 'string' }, maxItems: 10, type: 'array' },
        documentIds: documentIdsSchema,
        forwardedAttachments: forwardedAttachmentsSchema,
        to: addressArray('Recipient email addresses.'),
        cc: addressArray('CC addresses.'),
        bcc: addressArray('BCC addresses.'),
        subject: { type: 'string', description: 'Subject line.' },
        body: { type: 'string', description: 'Body of the email (plain text or Markdown when format is rich).' },
        format: { type: 'string', enum: ['plain', 'rich'], description: 'rich (Markdown formatted as HTML) or plain.' },
        replyToThreadId: {
          type: 'string',
          description: 'Gmail thread id from gmail_search, gmail_message_read, or gmail_thread_read.',
        },
        replyToMessageId: {
          type: 'string',
          description: 'RFC Message-ID paired with replyToThreadId from a Gmail read, not Gmail messageId.',
        },
      },
      required: ['to', 'subject', 'body'],
    },
  },
  {
    id: GMAIL_DRAFT_UPDATE_TOOL_ID,
    googleCapability: 'gmail.compose',
    category: 'email-calendar',
    summary: 'Revise an email draft already shown in the chat.',
    label: 'Revise Draft',
    requiresExplicitGrant: true,
    safe: false,
    description:
      'Replace the contents of a draft you previously created. Any edit '
      + 'invalidates an approval already given for it, so the person is asked '
      + 'again before it can be sent. Unattended mail arrivals use mailbox_compose with source:"gmail" '
      + 'for an unsent review form; they do not mutate provider drafts.',
    parameters: {
      type: 'object',
      properties: {
        accountId: { type: 'string', description: 'Optional authorized Gmail account id.' },
        attachmentIds: { description: 'Stored file IDs to attach (up to 10 combined, 25 MiB total). Existing Gmail draft files are kept.',
          items: { type: 'string' }, maxItems: 10, type: 'array' },
        documentIds: documentIdsSchema,
        forwardedAttachments: forwardedAttachmentsSchema,
        draftId: { type: 'string', description: 'The draft id from gmail_draft_create.' },
        to: addressArray('Recipient email addresses.'),
        cc: addressArray('CC addresses.'),
        bcc: addressArray('BCC addresses.'),
        subject: { type: 'string', description: 'Subject line.' },
        body: { type: 'string', description: 'Replacement body (plain text or Markdown when format is rich).' },
        format: { type: 'string', enum: ['plain', 'rich'], description: 'rich (Markdown formatted as HTML) or plain.' },
      },
      required: ['draftId', 'to', 'subject', 'body'],
    },
  },
  {
    id: GMAIL_DRAFT_SEND_TOOL_ID,
    googleCapability: 'gmail.compose',
    category: 'email-calendar',
    summary: 'Send an email draft as the requesting person.',
    label: 'Send Email',
    requiresExplicitGrant: true,
    // Structural, not a seeded policy row: the evaluator defaults to `allow`,
    // so a data-driven gate is simply absent wherever the seed never ran.
    requiresApproval: true,
    safe: false,
    description:
      'Send a draft you created, as the requesting person. Every send requires '
      + 'the person to review this exact draft and press Send. Standing permissions '
      + 'never waive email review.',
    parameters: {
      type: 'object',
      properties: {
        draftId: { type: 'string', description: 'The draft id from gmail_draft_create.' },
      },
      required: ['draftId'],
    },
  },
  ...GOOGLE_CALENDAR_TOOL_DEFINITIONS,
  {
    id: GMAIL_LABELS_LIST_TOOL_ID,
    googleCapability: 'gmail.read',
    category: 'email-calendar',
    summary: "List the mailbox's labels.",
    label: 'List Labels',
    requiresExplicitGrant: true,
    safe: true,
    description:
      'List the labels in the mailbox, with their ids — needed before applying '
      + 'or removing one.',
    parameters: { type: 'object', properties: {} },
  },
  {
    id: GMAIL_ORGANISE_TOOL_ID,
    googleCapability: 'gmail.modify',
    category: 'email-calendar',
    summary: 'Label, archive, mark read, or trash a thread.',
    label: 'Organise Email',
    requiresExplicitGrant: true,
    safe: false,
    description:
      'Tidy a thread: apply or remove labels, archive it, mark it read or '
      + 'unread, or move it to trash. Archiving and marking read are label '
      + 'changes in Gmail, so they are all one action here. Trash is '
      + 'recoverable in Gmail for 30 days.',
    parameters: {
      type: 'object',
      properties: {
        threadId: { type: 'string', description: 'The thread to change.' },
        addLabelIds: addressArray('Label ids to apply (from gmail_labels_list).'),
        removeLabelIds: addressArray('Label ids to remove.'),
        archive: { type: 'boolean', description: 'Remove it from the inbox.' },
        markRead: { type: 'boolean', description: 'Mark it read (false = unread).' },
        trash: { type: 'boolean', description: 'Move the thread to trash.' },
      },
      required: ['threadId'],
    },
  },
  {
    id: GMAIL_ATTACHMENT_READ_TOOL_ID,
    googleCapability: 'gmail.read',
    category: 'email-calendar',
    summary: 'Read the text of an email attachment.',
    label: 'Read Attachment',
    requiresExplicitGrant: true,
    safe: true,
    description:
      'Fetch an attachment from a message and return its text, when the file '
      + 'is text. It stores nothing. A PDF, an image or any other binary file '
      + 'answers with its size only: save it with gmail_attachment_save and read '
      + 'it with attachment_read instead. Use the attachmentId from '
      + 'gmail_message_read.',
    parameters: {
      type: 'object',
      properties: {
        messageId: { type: 'string', description: 'The message holding the attachment.' },
        attachmentId: { type: 'string', description: 'From gmail_message_read.' },
      },
      required: ['messageId', 'attachmentId'],
    },
  },
  {
    id: GMAIL_ATTACHMENT_SAVE_TOOL_ID,
    googleCapability: 'gmail.read',
    category: 'email-calendar',
    summary: 'Save an email attachment as a file.',
    label: 'Save Email Attachment',
    requiresExplicitGrant: true,
    // A read of the mailbox, like gmail_attachment_read, so no approval; not
    // `safe`, because it stores a file, as browser_download does.
    safe: false,
    description:
      'Save an attachment from a message as a file the requesting person owns (up to 25 MiB) and return its attachment id, '
      + 'or optionally save straight into a permitted Nessie Documents space/folder (`saveToDocs`). '
      + 'Copying personal mail into a shared space requires explicit confirmation (`confirmSharedSpace: true`). '
      + 'Use the attachmentId from gmail_message_read.',
    parameters: {
      type: 'object',
      properties: {
        accountId: { type: 'string', description: 'Optional authorized Gmail account id.' },
        messageId: { type: 'string', description: 'The message holding the attachment.' },
        attachmentId: { type: 'string', description: 'From gmail_message_read.' },
        saveToDocs: {
          type: 'object',
          description: 'Optional Nessie Documents destination. Personal mail into a shared space requires confirmSharedSpace: true.',
          properties: {
            spaceId: { type: 'string', description: 'Writable Documents space UUID in the selected team.' },
            parentPageId: { type: 'string', description: 'Optional parent page UUID inside that space.' },
            title: { type: 'string', description: 'Optional document title; defaults to the attachment filename.' },
            confirmSharedSpace: { type: 'boolean', description: 'Set true only after confirming shared-space disclosure with the user.' },
          },
          required: ['spaceId'],
        },
      },
      required: ['messageId', 'attachmentId'],
    },
  },
  {
    id: CONTACTS_SEARCH_TOOL_ID,
    googleCapability: 'contacts.read',
    category: 'email-calendar',
    summary: 'Find an email address for a name.',
    label: 'Find Contact',
    requiresExplicitGrant: true,
    safe: true,
    description:
      'Look up an email address by name, from the requesting person’s Google '
      + 'contacts and their organisation directory. Use this before writing to '
      + 'somebody you only know by name — never guess an address.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'A name or partial address.' },
      },
      required: ['query'],
    },
  },
]
