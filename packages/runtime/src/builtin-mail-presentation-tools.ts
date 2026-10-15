import type { BuiltinToolDefinition } from './builtin-tools-types.js'

export const MAIL_PRESENT_TOOL_ID = 'mail_present'

/**
 * Opens the connected-mail surface without reading, drafting, or sending mail.
 * Provider-specific tools remain the authority for those operations.
 */
export const MAIL_PRESENT_TOOL_DEFINITION: BuiltinToolDefinition = {
  category: 'email-calendar',
  description:
    'Show connected emails as persistent expandable cards in this chat. Use mode thread for one email, '
    + 'or mode account with threadIds for a fixed mailbox-style list of up to ten selected conversations. '
    + 'Use this when presenting email search results instead of writing a prose list. '
    + 'Without threadIds, account opens Mail; compose opens its editor. No email is sent or copied into chat. '
    + 'In unattended mail automation, delivery deferred means no message was posted: '
    + 'the doorway is held until a useful notification is chosen at completion.',
  id: MAIL_PRESENT_TOOL_ID,
  label: 'Show emails',
  parameters: {
    properties: {
      source: { enum: ['gmail', 'mailbox'], type: 'string' },
      accountId: { description: 'The connected mail account id.', type: 'string' },
      mode: { enum: ['account', 'thread', 'compose'], type: 'string' },
      threadId: { description: 'Provider thread id, when opening a thread or reply.', type: 'string' },
      threadIds: { description: 'Up to 10 provider thread ids for a selected review list.', items: { type: 'string' }, type: 'array' },
      draftId: { description: 'Gmail draft id, when opening an existing draft.', type: 'string' },
    },
    required: ['source', 'accountId', 'mode'],
    type: 'object',
  },
  requiresExplicitGrant: true,
  // This leaves a durable, restricted doorway in the conversation. It has no
  // provider side effect, but matches card_post rather than a read-only tool.
  safe: false,
  summary: 'Open an entitled connected-mail review surface.',
}
