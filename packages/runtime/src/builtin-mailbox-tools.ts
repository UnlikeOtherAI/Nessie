import { EMAIL_SEND_MEDIA_GUIDANCE } from './builtin-email-media-guidance.js'
import type { BuiltinToolDefinition } from './builtin-tools-types.js'

export const MAILBOX_ACCOUNTS_LIST_TOOL_ID = 'mailbox_accounts_list'
export const MAILBOX_FOLDERS_LIST_TOOL_ID = 'mailbox_folders_list'
export const MAILBOX_SEARCH_TOOL_ID = 'mailbox_search'
export const MAILBOX_READ_TOOL_ID = 'mailbox_read'
export const MAILBOX_ATTACHMENT_READ_TOOL_ID = 'mailbox_attachment_read'
export const MAILBOX_ATTACHMENT_SAVE_TOOL_ID = 'mailbox_attachment_save'
export const MAILBOX_ORGANISE_TOOL_ID = 'mailbox_organise'
export const MAILBOX_MARK_READ_TOOL_ID = 'mailbox_mark_read'
export const MAILBOX_COMPOSE_TOOL_ID = 'mailbox_compose'
export const MAILBOX_SEND_TOOL_ID = 'mailbox_send'

const forwardedAttachmentsSchema = {
  type: 'array' as const,
  maxItems: 10,
  description: 'Existing attachments forwarded from entitled mail messages (up to 10 combined with other files).',
  items: {
    type: 'object' as const,
    properties: {
      source: { enum: ['gmail', 'mailbox', 'microsoft'], type: 'string' },
      accountId: { description: 'Authorized account UUID holding the source message.', type: 'string' },
      threadId: { description: 'Provider thread reference (or IMAP folder UID string for mailbox).', type: 'string' },
      messageId: { description: 'Source message id (or IMAP UID string for mailbox).', type: 'string' },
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
  description: 'Accessible Nessie Documents page IDs to attach (PDF/Office/file or Markdown export; 25 MiB total).',
}

const saveToDocsSchema = {
  type: 'object' as const,
  description:
    'Optional Documents destination to save the file into directly instead of pending uploads alone. '
    + 'Copying personal mail into a shared space requires explicit confirmation first.',
  properties: {
    spaceId: { description: 'Target writable Nessie Documents space UUID in the selected team.', type: 'string' },
    parentPageId: { description: 'Optional parent folder/page UUID inside that space.', type: 'string' },
    title: { description: 'Optional page title; defaults to the attachment filename.', type: 'string' },
    confirmSharedSpace: {
      description: 'Set true only after the person confirms saving a personal email attachment into a shared space.',
      type: 'boolean',
    },
  },
  required: ['spaceId'],
}

/**
 * Tools for a mailbox somebody connected over SMTP/IMAP — agent email Model A
 * (docs/plans/2026-09-02-agent-email.md §2.2). The provider holds the mail;
 * these run live against it and keep no copy.
 *
 * A third mail family beside `gmail_*` and `email_*` looks like duplication and
 * is not: the three name three different resources. `gmail_*` acts on the
 * requesting person's Google account through Google's API, `email_*` acts on
 * the agent's own hosted mailbox and takes no handle at all, and these act on a
 * mailbox a person or a team connected with a password. Collapsing them would
 * give an agent holding two of them an ambiguous send path, which is the one
 * mistake in mail you cannot take back.
 *
 * Every id here is optional-by-default and useless without two separate
 * decisions: the tool-level grant (`requiresExplicitGrant`) and a per-mailbox
 * access row. The tool grant alone reaches nothing.
 */

export const MAILBOX_TOOL_DEFINITIONS: BuiltinToolDefinition[] = [
  {
    category: 'email-calendar',
    description:
      'List SMTP/IMAP connected mailboxes granted to this agent in the selected team or personal scope, '
      + 'with account id, email address, label, audience scope, status, and send capability.',
    id: MAILBOX_ACCOUNTS_LIST_TOOL_ID,
    label: 'List Connected Mailboxes',
    parameters: { properties: {}, type: 'object' },
    requiresExplicitGrant: true,
    safe: true,
    summary: 'List connected SMTP/IMAP mailboxes granted to this agent.',
  },
  {
    category: 'email-calendar',
    description:
      'List normalized folders and unread counts (INBOX, Sent, Archive, Trash, and custom folders) '
      + 'for a connected SMTP/IMAP mailbox.',
    id: MAILBOX_FOLDERS_LIST_TOOL_ID,
    label: 'List Mailbox Folders',
    parameters: {
      properties: {
        accountId: { description: 'Connected mailbox id (alias for connectionId).', type: 'string' },
        connectionId: { description: 'Connected mailbox id when more than one is available.', type: 'string' },
      },
      type: 'object',
    },
    requiresExplicitGrant: true,
    safe: true,
    summary: 'List folders and unread counts in a connected mailbox.',
  },
  {
    description:
      'Post the universal compose chat card for a connected mailbox or Gmail '
      + 'mailbox. Supports plain or rich Markdown text plus attachmentIds, documentIds, and forwardedAttachments. '
      + 'Human Send authorizes the edited email and sends directly through Mail; '
      + 'the model must not send it again or ask for a second approval. Clients-enrolled mailboxes '
      + 'require Clients channel access and clients_read/clients_reply instead; ordinary compose cannot send there.',
    category: 'email-calendar',
    id: MAILBOX_COMPOSE_TOOL_ID,
    label: 'Compose From Mailbox',
    parameters: {
      properties: {
        source: { description: 'mailbox (default) or gmail.', enum: ['mailbox', 'gmail'], type: 'string' },
        accountId: { description: 'The authorized account reference; required for Gmail.', type: 'string' },
        threadId: { description: 'Provider/UI thread reference for a reply.', type: 'string' },
        inReplyTo: { description: 'RFC Message-ID being replied to.', type: 'string' },
        inReplyToUid: { description: 'Connected IMAP reply UID; Gmail uses threadId instead.', type: 'number' },
        folder: { description: 'Exact IMAP folder for reply UIDs; defaults to INBOX.', type: 'string' },
        uidValidity: { description: 'IMAP UIDVALIDITY returned by read/search for this reply.', type: 'number' },
        replyAll: { type: 'boolean', description: 'Derive all original Sender/To/Cc recipients, excluding this account. '
          + 'Requires an exact original: IMAP UID and epoch, or Gmail threadId and replyMessageId. '
          + 'Omit to/cc/bcc; the person reviews and may edit recipients before human Send. Never a send grant.' },
        replyMessageId: { type: 'string', description: 'Exact Gmail provider message id for Reply all, from the read.' },
        connectionId: {
          description: 'Which connected mailbox to compose from when more than one is available.',
          type: 'string',
        },
        to: { description: 'Proposed recipient addresses.', items: { type: 'string' }, type: 'array' },
        cc: { description: 'Proposed CC recipient addresses.', items: { type: 'string' }, type: 'array' },
        bcc: { description: 'Proposed BCC recipient addresses.', items: { type: 'string' }, type: 'array' },
        subject: { description: 'Proposed subject line.', type: 'string' },
        text: { description: 'Proposed message body in Markdown or plain text.', type: 'string' },
        format: { description: 'Body formatting: rich (Markdown formatted as HTML, default) or plain.', enum: ['plain', 'rich'], type: 'string' },
        attachmentIds: { description: 'Stored file IDs to attach (up to 10 combined, 25 MiB total).',
          items: { type: 'string' }, maxItems: 10, type: 'array' },
        documentIds: documentIdsSchema,
        forwardedAttachments: forwardedAttachmentsSchema,
      },
      type: 'object',
    },
    requiresExplicitGrant: true,
    safe: false,
    summary: 'Post a compose or reply card for connected mail or Gmail.',
  },
  {
    description:
      'Search a connected mailbox and return matching messages with sender, '
      + 'subject, date, UID and UIDVALIDITY. Every field narrows the search and they combine, '
      + 'so prefer a precise search over listing everything. Searches inspect at '
      + 'most the newest 2,000 messages; a notice says when older matches may exist. '
      + 'Omit all fields to get the most recent mail.',
    category: 'email-calendar',
    id: MAILBOX_SEARCH_TOOL_ID,
    label: 'Search Mailbox',
    parameters: {
      properties: {
        accountId: { description: 'Connected mailbox id (alias for connectionId).', type: 'string' },
        before: { description: 'Only mail strictly before this date, as YYYY-MM-DD.', type: 'string' },
        connectionId: {
          description:
            'Which connected mailbox. Needed only when more than one is available.',
          type: 'string',
        },
        flaggedOnly: { description: 'Only flagged/starred messages.', type: 'boolean' },
        folder: { description: 'Folder to search. Defaults to INBOX.', type: 'string' },
        from: { description: 'Match the sender address or name.', type: 'string' },
        hasAttachment: { description: 'Only messages with (true) or without (false) attachments.', type: 'boolean' },
        limit: { type: 'number', description: 'How many messages (1–50, default 15).' },
        since: {
          description: 'Only mail on or after this date, as YYYY-MM-DD.',
          type: 'string',
        },
        subject: { description: 'Match words in the subject.', type: 'string' },
        text: { description: 'Match words anywhere in the message.', type: 'string' },
        to: { description: 'Match a recipient address or name.', type: 'string' },
        unseenOnly: { description: 'Only unread messages.', type: 'boolean' },
      },
      type: 'object',
    },
    requiresExplicitGrant: true,
    safe: true,
    summary: 'Search a connected SMTP/IMAP mailbox.',
  },
  {
    description:
      'Read one message from a connected mailbox in full, by the UID that '
      + 'mailbox_search returned, including attachment index, partId, sizeBytes, contentType, '
      + '.ics calendarInvite summary, and deliveryReport. Reading uses BODY.PEEK and does not mark it read.',
    category: 'email-calendar',
    id: MAILBOX_READ_TOOL_ID,
    label: 'Read Mailbox Message',
    parameters: {
      properties: {
        accountId: { description: 'Connected mailbox id (alias for connectionId).', type: 'string' },
        connectionId: { type: 'string' },
        folder: { description: 'Defaults to INBOX.', type: 'string' },
        uid: { description: 'The UID from mailbox_search.', type: 'number' },
      },
      required: ['uid'],
      type: 'object',
    },
    requiresExplicitGrant: true,
    safe: true,
    summary: 'Read one message from a connected mailbox.',
  },
  {
    category: 'email-calendar',
    description:
      'Extract bounded UTF-8 text, Office document text, or PDF text page-by-page from an attachment on a '
      + 'connected mailbox message without storing bytes in Nessie. Use attachmentIndex (0-based) or partId '
      + 'returned by mailbox_read.',
    id: MAILBOX_ATTACHMENT_READ_TOOL_ID,
    label: 'Read Mailbox Attachment',
    parameters: {
      properties: {
        accountId: { description: 'Connected mailbox id (alias for connectionId).', type: 'string' },
        connectionId: { type: 'string' },
        folder: { description: 'IMAP folder holding the message; defaults to INBOX.', type: 'string' },
        uid: { description: 'Message UID from mailbox_search or mailbox_read.', type: 'number' },
        uidValidity: { description: 'Optional UIDVALIDITY from mailbox_read to verify folder epoch.', type: 'number' },
        attachmentIndex: { description: '0-based attachment index from mailbox_read.', type: 'number' },
        partId: { description: 'Optional MIME section partId from mailbox_read.', type: 'string' },
        offset: { description: 'Character offset for continuing a long text file (default 0).', type: 'number' },
        limit: { description: 'Maximum characters to return (1–12000, default 8000).', type: 'number' },
      },
      required: ['uid', 'attachmentIndex'],
      type: 'object',
    },
    requiresExplicitGrant: true,
    safe: true,
    summary: 'Read text or PDF pages from a connected-mailbox attachment.',
  },
  {
    category: 'email-calendar',
    description:
      'Save an attachment (up to 25 MiB) from a connected-mailbox message into FileService (`attachmentId`) '
      + 'and optionally straight into a permitted Nessie Documents space/folder (`saveToDocs`). Saving a personal '
      + 'mailbox attachment into a shared space requires explicit confirmation (`confirmSharedSpace: true`).',
    id: MAILBOX_ATTACHMENT_SAVE_TOOL_ID,
    label: 'Save Mailbox Attachment',
    parameters: {
      properties: {
        accountId: { description: 'Connected mailbox id (alias for connectionId).', type: 'string' },
        connectionId: { type: 'string' },
        folder: { description: 'IMAP folder holding the message; defaults to INBOX.', type: 'string' },
        uid: { description: 'Message UID from mailbox_search or mailbox_read.', type: 'number' },
        uidValidity: { description: 'Optional UIDVALIDITY from mailbox_read.', type: 'number' },
        attachmentIndex: { description: '0-based attachment index from mailbox_read.', type: 'number' },
        partId: { description: 'Optional MIME section partId from mailbox_read.', type: 'string' },
        saveToDocs: saveToDocsSchema,
      },
      required: ['uid', 'attachmentIndex'],
      type: 'object',
    },
    requiresExplicitGrant: true,
    safe: false,
    summary: 'Save a connected-mailbox attachment to files or Documents.',
  },
  {
    category: 'email-calendar',
    description:
      'Organise messages in a connected SMTP/IMAP mailbox: mark read/unread, flag/unflag, archive, move to '
      + 'a folder, or move to Trash. Pass either folder + uidValidity + uids[] from mailbox_search/read or '
      + 'signed threadIds[]. Fenced by UIDVALIDITY so stale references change nothing.',
    id: MAILBOX_ORGANISE_TOOL_ID,
    label: 'Organise Mailbox Mail',
    parameters: {
      properties: {
        accountId: { description: 'Connected mailbox id (alias for connectionId).', type: 'string' },
        connectionId: { type: 'string' },
        folder: { description: 'Source IMAP folder; defaults to INBOX.', type: 'string' },
        uidValidity: { description: 'The folder UIDVALIDITY returned by mailbox_search/mailbox_read.', type: 'number' },
        uids: { description: '1–50 distinct exact message UIDs.', items: { type: 'number' }, type: 'array' },
        threadIds: { description: 'Signed connected-mail thread IDs (alternative to uids).', items: { type: 'string' }, type: 'array' },
        markRead: { description: 'true marks read (\\Seen); false marks unread.', type: 'boolean' },
        flagged: { description: 'true flags/stars (\\Flagged); false removes flag.', type: 'boolean' },
        archive: { description: 'true moves messages to the mailbox Archive folder.', type: 'boolean' },
        trash: { description: 'true moves messages to Trash.', type: 'boolean' },
        moveToFolder: { description: 'Exact destination folder id/name from mailbox_folders_list.', type: 'string' },
      },
      type: 'object',
    },
    requiresExplicitGrant: true,
    safe: false,
    summary: 'Mark read, flag, archive, move, or trash connected-mailbox mail.',
  },
  {
    category: 'email-calendar',
    id: MAILBOX_MARK_READ_TOOL_ID,
    label: 'Mark Mailbox Messages Read',
    description: 'Mark exact connected-mailbox messages read without replying or changing other flags. '
      + 'Pass the folder, UIDVALIDITY and message UIDs returned by mailbox_search or mailbox_read. '
      + 'If UIDVALIDITY changed or any UID is missing, nothing is changed. Reading mail alone never marks it read.',
    parameters: {
      properties: {
        connectionId: { type: 'string' },
        folder: { description: 'Defaults to INBOX; must be the folder the UIDs came from.', type: 'string' },
        uidValidity: { description: 'The UIDVALIDITY returned by search/read.', type: 'number' },
        uids: { description: '1–50 distinct exact message UIDs.', items: { type: 'number' }, type: 'array' },
      },
      required: ['uidValidity', 'uids'],
      type: 'object',
    },
    requiresExplicitGrant: true,
    safe: false,
    summary: 'Mark exact messages read in a connected SMTP/IMAP mailbox.',
  },
  {
    description:
      'Send an email from a connected mailbox. It goes out as that mailbox’s own '
      + 'address — you cannot send as anybody else. Supports attachmentIds, documentIds, forwardedAttachments, '
      + 'and rich Markdown or plain text. A person is asked to approve '
      + 'it before it leaves; you will be told when that happens. Clients-enrolled mailboxes refuse this '
      + 'ordinary send; use your separate Clients channel access, clients_read signed receipt and clients_reply.'
      + EMAIL_SEND_MEDIA_GUIDANCE,
    category: 'email-calendar',
    id: MAILBOX_SEND_TOOL_ID,
    label: 'Send From Mailbox',
    parameters: {
      properties: {
        accountId: { description: 'Connected mailbox id (alias for connectionId).', type: 'string' },
        attachmentIds: { description: 'Stored file IDs to attach (up to 10 combined, 25 MiB total).',
          items: { type: 'string' }, maxItems: 10, type: 'array' },
        documentIds: documentIdsSchema,
        forwardedAttachments: forwardedAttachmentsSchema,
        bcc: { items: { type: 'string' }, type: 'array' },
        cc: { items: { type: 'string' }, type: 'array' },
        connectionId: { type: 'string' },
        folder: { description: 'Exact IMAP folder for the reply UID; defaults to INBOX.', type: 'string' },
        format: { description: 'Body formatting: rich (Markdown formatted as HTML, default) or plain.', enum: ['plain', 'rich'], type: 'string' },
        uidValidity: { description: 'Current folder UIDVALIDITY; required for every UID reply, including INBOX.', type: 'number' },
        inReplyToUid: {
          description:
            'The UID of the message being replied to, so the recipient’s mail '
            + 'client threads the reply where they expect it.',
          type: 'number',
        },
        subject: { type: 'string' },
        text: { description: 'The message body in Markdown or plain text.', type: 'string' },
        to: { items: { type: 'string' }, type: 'array' },
      },
      required: ['to', 'subject', 'text'],
      type: 'object',
    },
    requiresExplicitGrant: true,
    // Declared in code, never in `PolicyRule` data: the policy evaluator's
    // default verdict is `allow`, so a data-only gate is simply absent in any
    // organisation whose seed never wrote a send rule.
    requiresApproval: true,
    safe: false,
    summary: 'Send an email from a connected mailbox.',
  },
]
