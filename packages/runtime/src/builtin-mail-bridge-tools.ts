import type { BuiltinToolDefinition } from './builtin-tools-types.js'

/**
 * Unified mail-to-workspace bridges and internal `Channels > INBOX` triage
 * tools (docs/plans/2026-12-07-channels-inbox/agents-and-mcp.md §2.1).
 *
 * Bridges connect entitled mail threads across Gmail, Microsoft 365, and
 * SMTP/IMAP mailboxes to Projects, Finance cash intake, and Calendar RSVPs inside
 * the selected team, enforcing `Only you` confirmation gates before copying
 * personal correspondence into shared team destinations.
 */

export const MAIL_CREATE_TICKET_TOOL_ID = 'mail_create_ticket'
export const MAIL_SEND_TO_FINANCE_TOOL_ID = 'mail_send_to_finance'
export const MAIL_CALENDAR_RSVP_TOOL_ID = 'mail_calendar_rsvp'

export const CHANNELS_INBOX_UNREAD_TOOL_ID = 'channels_inbox_unread'
export const CHANNELS_THREADS_LIST_TOOL_ID = 'channels_threads_list'
export const CHANNELS_MARK_READ_TOOL_ID = 'channels_mark_read'

const sourceSchema = {
  type: 'string' as const,
  enum: ['gmail', 'mailbox', 'microsoft'],
  description: 'Mail provider owning the source conversation.',
}

export const MAIL_BRIDGE_TOOL_DEFINITIONS: BuiltinToolDefinition[] = [
  {
    id: MAIL_CREATE_TICKET_TOOL_ID,
    category: 'email-calendar',
    label: 'Create Ticket From Email',
    summary: 'Create a project ticket from an email thread.',
    requiresExplicitGrant: true,
    safe: false,
    description:
      'Create a project ticket in the selected team linked to an entitled email thread '
      + '(`/channels/inbox/mail/...`), optionally copying attachments. Creating a ticket from a personal '
      + 'mailbox requires explicit confirmation (`confirmSharedProject: true`) first.',
    parameters: {
      type: 'object',
      properties: {
        source: sourceSchema,
        accountId: { type: 'string', description: 'Authorized account UUID (optional when only one account is available).' },
        threadId: { type: 'string', description: 'Provider thread reference (Gmail/M365 threadId or signed mailbox token).' },
        uid: { type: 'number', description: 'IMAP message UID when targeting a connected mailbox without a thread token.' },
        folder: { type: 'string', description: 'Optional IMAP folder name (defaults to INBOX).' },
        projectId: { type: 'string', description: 'Target project UUID in the selected team.' },
        title: { type: 'string', description: 'Optional ticket title; defaults to the email subject.' },
        description: { type: 'string', description: 'Optional ticket description; defaults to a concise summary + thread link.' },
        includeAttachments: { type: 'boolean', description: 'Copy attachments from the latest message onto the ticket (25 MiB cap).' },
        confirmSharedProject: {
          type: 'boolean',
          description: 'Set true only after confirming shared project creation from personal mail.',
        },
      },
      required: ['source', 'projectId'],
    },
  },
  {
    id: MAIL_SEND_TO_FINANCE_TOOL_ID,
    category: 'email-calendar',
    label: 'Send Email Receipt To Finance',
    summary: 'Submit an email receipt or invoice attachment to Finance.',
    requiresExplicitGrant: true,
    safe: false,
    description:
      'Submit a PDF, JPEG, PNG, or XML invoice/receipt attachment (up to 10 MiB) from an entitled email into '
      + 'the selected team’s Finance cash receipt intake, respecting team Finance permissions and requiring '
      + '`confirmSharedFinance: true` before copying from a personal mailbox.',
    parameters: {
      type: 'object',
      properties: {
        source: sourceSchema,
        accountId: { type: 'string', description: 'Authorized account UUID.' },
        threadId: { type: 'string', description: 'Provider thread reference (for gmail/microsoft).' },
        uid: { type: 'number', description: 'IMAP message UID (for mailbox).' },
        messageId: { type: 'string', description: 'Message id inside the thread (or IMAP UID string).' },
        attachmentIndex: { type: 'number', description: '0-based attachment index from reading the email.' },
        folder: { type: 'string', description: 'Optional IMAP folder name (defaults to INBOX).' },
        amount: { type: 'string', description: 'Positive decimal receipt/invoice amount (e.g. "125.00").' },
        currency: { type: 'string', description: 'Optional 3-letter ISO currency code (defaults to cash book currency).' },
        note: { type: 'string', description: 'Optional receipt label/note.' },
        confirmSharedFinance: {
          type: 'boolean',
          description: 'Set true only after confirming shared Finance submission from personal mail.',
        },
      },
      required: ['source', 'attachmentIndex'],
    },
  },
  {
    id: MAIL_CALENDAR_RSVP_TOOL_ID,
    category: 'email-calendar',
    label: 'RSVP To Email Calendar Invite',
    summary: 'Respond to a calendar invite in an email with conflict preview.',
    requiresApproval: true,
    requiresExplicitGrant: true,
    safe: false,
    description:
      'Respond accept, tentative, or decline to an `.ics` calendar invitation inside an entitled email, '
      + 'checking overlapping calendar events for conflicts and sending via Google Calendar, Microsoft Calendar, '
      + 'or an iMIP reply.',
    parameters: {
      type: 'object',
      properties: {
        source: sourceSchema,
        accountId: { type: 'string', description: 'Authorized account UUID.' },
        threadId: { type: 'string', description: 'Provider thread reference.' },
        uid: { type: 'number', description: 'IMAP message UID (for mailbox).' },
        messageId: { type: 'string', description: 'Message id holding the `.ics` invite.' },
        inviteUid: { type: 'string', description: 'Optional iCalendar UID to match on the message.' },
        folder: { type: 'string', description: 'Optional IMAP folder name (defaults to INBOX).' },
        response: { type: 'string', enum: ['accept', 'tentative', 'decline'], description: 'RSVP response to send.' },
      },
      required: ['source', 'response'],
    },
  },
]

export const CHANNELS_INBOX_TOOL_DEFINITIONS: BuiltinToolDefinition[] = [
  {
    id: CHANNELS_INBOX_UNREAD_TOOL_ID,
    category: 'channels',
    label: 'Check Channels Inbox Unread',
    summary: 'Summarize unread projects, direct messages, channels, and threads.',
    requiresExplicitGrant: true,
    safe: true,
    description:
      'Summarize the requesting person’s unread `Channels > INBOX` items inside the selected team, grouped '
      + 'into projects, direct messages, shared channels, and followed discussion threads total.',
    parameters: {
      type: 'object',
      properties: {},
    },
  },
  {
    id: CHANNELS_THREADS_LIST_TOOL_ID,
    category: 'channels',
    label: 'List Followed Channel Threads',
    summary: 'List followed discussion threads and their unread reply state.',
    requiresExplicitGrant: true,
    safe: true,
    description:
      'List followed discussion threads in the selected team with unread badge state, reply count, and latest '
      + 'readable reply preview.',
    parameters: {
      type: 'object',
      properties: {
        unreadOnly: { type: 'boolean', description: 'Only return threads with unread replies.' },
        limit: { type: 'integer', description: 'Maximum threads to return (1–50, default 20).' },
      },
    },
  },
  {
    id: CHANNELS_MARK_READ_TOOL_ID,
    category: 'channels',
    label: 'Mark Channels Inbox Read',
    summary: 'Mark a channel, project, direct chat, shared bucket, or threads read.',
    requiresExplicitGrant: true,
    safe: false,
    description:
      'Mark entitled unread items in the selected team’s `Channels > INBOX` as read for one scope: '
      + 'project, channel, direct, shared, or followed threads.',
    parameters: {
      type: 'object',
      properties: {
        scope: {
          type: 'string',
          enum: ['project', 'channel', 'direct', 'shared', 'threads'],
          description: 'Which `Channels > INBOX` bucket to mark read.',
        },
        projectId: { type: 'string', description: 'Required when scope is project.' },
        channelId: { type: 'string', description: 'Required when scope is channel.' },
      },
      required: ['scope'],
    },
  },
]
