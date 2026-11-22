import { EMAIL_SEND_MEDIA_GUIDANCE } from './builtin-email-media-guidance.js'
import type { BuiltinToolDefinition } from './builtin-tools-types.js'

export const MAILBOX_SEARCH_TOOL_ID = 'mailbox_search'
export const MAILBOX_READ_TOOL_ID = 'mailbox_read'
export const MAILBOX_MARK_READ_TOOL_ID = 'mailbox_mark_read'
export const MAILBOX_COMPOSE_TOOL_ID = 'mailbox_compose'
export const MAILBOX_SEND_TOOL_ID = 'mailbox_send'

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
    description:
      'Post the universal compose chat card for a connected mailbox or Gmail '
      + 'mailbox. Human Send authorizes the edited email and sends directly through Mail; '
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
        text: { description: 'Proposed plain-text message body.', type: 'string' },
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
        connectionId: {
          description:
            'Which connected mailbox. Needed only when more than one is available.',
          type: 'string',
        },
        folder: { description: 'Folder to search. Defaults to INBOX.', type: 'string' },
        from: { description: 'Match the sender address or name.', type: 'string' },
        limit: { description: 'How many messages (1–50, default 15).', type: 'number' },
        since: {
          description: 'Only mail on or after this date, as YYYY-MM-DD.',
          type: 'string',
        },
        subject: { description: 'Match words in the subject.', type: 'string' },
        text: { description: 'Match words anywhere in the message.', type: 'string' },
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
      + 'mailbox_search returned. Reading does not mark it as read for the person '
      + 'whose mailbox it is.',
    category: 'email-calendar',
    id: MAILBOX_READ_TOOL_ID,
    label: 'Read Mailbox Message',
    parameters: {
      properties: {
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
      + 'address — you cannot send as anybody else. A person is asked to approve '
      + 'it before it leaves; you will be told when that happens. Clients-enrolled mailboxes refuse this '
      + 'ordinary send; use your separate Clients channel access, clients_read signed receipt and clients_reply.'
      + EMAIL_SEND_MEDIA_GUIDANCE,
    category: 'email-calendar',
    id: MAILBOX_SEND_TOOL_ID,
    label: 'Send From Mailbox',
    parameters: {
      properties: {
        attachmentIds: { description: 'Stored file IDs to attach (up to 10, 25 MiB total). Existing Gmail draft files are kept.',
          items: { type: 'string' }, maxItems: 10, type: 'array' },
        bcc: { items: { type: 'string' }, type: 'array' },
        cc: { items: { type: 'string' }, type: 'array' },
        connectionId: { type: 'string' },
        folder: { description: 'Exact IMAP folder for the reply UID; defaults to INBOX.', type: 'string' },
        uidValidity: { description: 'Current folder UIDVALIDITY; required for every UID reply, including INBOX.', type: 'number' },
        inReplyToUid: {
          description:
            'The UID of the message being replied to, so the recipient’s mail '
            + 'client threads the reply where they expect it.',
          type: 'number',
        },
        subject: { type: 'string' },
        text: { description: 'The message body in Markdown.', type: 'string' },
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
