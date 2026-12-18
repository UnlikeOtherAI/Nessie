import { KINDS, NESSIE_HELP_TOOL, NESSIE_OPEN_PAGE_TOOL, OBJECT_KINDS, type ObjectKind } from '@nessie/schemas'

import type { BuiltinToolDefinition } from './builtin-tools-types.js'

export const CONVERSATION_REFERENCE_TOOL_ID = 'conversation_reference'

/**
 * Show a conversation with an agent as a live card in this chat.
 *
 * Registered exactly like `card_post` and for the same reason: `safe: false`,
 * no `personalAssistantOnly`, no explicit grant. Pointing at a conversation is
 * a better-shaped message, not a wider permission — what a viewer then sees is
 * decided per viewer by the card's own read
 * (`GET /api/v1/agents/threads/:threadId/conversation`), and the handler bounds which
 * conversations may be pointed at: the acting person's own visibility, or, for
 * a run with nobody asking, its own channel.
 *
 * Spec: docs/plans/2026-09-08-agent-conversations.md § "The doorway".
 */
export const CONVERSATION_REFERENCE_TOOL_DEFINITION: BuiltinToolDefinition = {
  id: CONVERSATION_REFERENCE_TOOL_ID,
  category: 'conversation',
  summary: 'Show a conversation with an agent as a live card in this chat.',
  label: 'Show conversation',
  description:
    'Put a live card for another conversation into this chat, so the person can watch '
    + 'it or step into it without being sent to go and look. The card reads itself: it '
    + 'shows the conversation\'s title, whether it is running, queued, waiting or done, '
    + 'what it is doing right now, and opens it when pressed — all of it current every '
    + 'time anyone looks. So do NOT narrate the status in your own words, and never '
    + 'state one you were not told: say why you are showing it and let the card say how '
    + 'it is going. Take the thread id from agent_conversations_list or from a '
    + 'conversation you just started; never invent one.',
  parameters: {
    type: 'object',
    properties: {
      conversation: {
        type: 'string',
        description: 'The conversation to show, by thread id.',
      },
      note: {
        type: 'string',
        description:
          'Optional one line to post with the card, e.g. why you are showing it. '
          + 'Omit for a plain default. Never a status — the card carries that.',
      },
    },
    required: ['conversation'],
  },
  safe: false,
}

const NESSIE_LINK_KINDS: readonly string[] = [
  ...OBJECT_KINDS.filter((kind): kind is ObjectKind => KINDS[kind].path !== null),
  'executor',
]

const NESSIE_LINK_TOOL_DEFINITION: BuiltinToolDefinition = {
  id: 'nessie_link', category: 'conversation', label: 'Link to Nessie',
  summary: 'Create a named link to a looked-up Nessie resource.', safe: true,
  description: 'Create a Markdown link using a name and identifiers already returned by a lookup tool. '
    + 'Use this when that result has no link. This formats a route; it does not discover resources, '
    + 'verify existence or grant access. A document needs its spaceId; a ticket, board or dashboard needs projectId; '
    + 'a conversation needs channelId; a message needs channelId and threadId; a terminal needs computerId '
    + '(executorId is also accepted); a mail_message needs agentId and conversationId; a mail_thread needs source '
    + 'and accountId; an email account (connection) needs the accountKind the account list gave it. '
    + 'For a message reply, supply its rootMessageId too. IDs belong in tool arguments, not visible prose.',
  parameters: {
    type: 'object',
    properties: {
      kind: { type: 'string', enum: NESSIE_LINK_KINDS },
      id: { type: 'string', minLength: 1 }, name: { type: 'string', minLength: 1 },
      projectId: { type: 'string' }, channelId: { type: 'string' }, threadId: { type: 'string' },
      spaceId: { type: 'string' }, computerId: { type: 'string' }, executorId: { type: 'string' },
      rootMessageId: { type: 'string' }, agentId: { type: 'string' }, conversationId: { type: 'string' },
      source: { type: 'string' }, accountId: { type: 'string' },
      accountKind: { type: 'string', enum: ['provider', 'mailbox'] },
    },
    required: ['kind', 'id', 'name'],
  },
}

/**
 * Help with Nessie itself, and taking the person to the page. Every agent a
 * member talks to holds both (`tool-policy.ts`): they read the published guide
 * and the page map, and grant access to nothing.
 * Spec: docs/standards/help-and-navigation.md.
 */
const NESSIE_HELP_TOOL_DEFINITION: BuiltinToolDefinition = {
  id: NESSIE_HELP_TOOL, category: 'conversation', label: 'Nessie help',
  summary: 'Look up how to do something in Nessie and which page it is on.', safe: true,
  description: 'Look up how Nessie itself works and where things are: the steps from its guide and the pages to open. '
    + 'Use it before telling somebody how or where to do something in Nessie; never describe menus from memory. '
    + 'query is a few English words for the task, such as "invite colleague". language is the language the person '
    + 'writes in: the steps come back with the names they see on screen. section reads one section or guide page '
    + 'an answer named. With no arguments it lists every page and guide topic.',
  parameters: {
    type: 'object',
    properties: {
      query: { type: 'string', maxLength: 300 },
      language: { type: 'string', description: 'BCP 47 tag, such as cs or es.', minLength: 2, maxLength: 35 },
      section: { type: 'string', description: 'An id from an answer, such as people#invite-someone.', maxLength: 200 },
    },
    additionalProperties: false,
  },
}

const NESSIE_OPEN_PAGE_TOOL_DEFINITION: BuiltinToolDefinition = {
  id: NESSIE_OPEN_PAGE_TOOL, category: 'conversation', label: 'Open a page',
  summary: 'Open a page of Nessie on the screen of the person you are talking to.', safe: false,
  description: 'Take the person you are talking to straight to a page of Nessie, on the screen they wrote from. '
    + 'Use it when they ask to be taken, shown or opened a page, or say yes to your offer; never uninvited. '
    + 'page is an address from nessie_help or from a link another tool returned, such as /admin/people. '
    + 'Link the page in your reply too and say what to press there.',
  parameters: {
    type: 'object',
    properties: { page: { type: 'string', maxLength: 400 } },
    required: ['page'],
    additionalProperties: false,
  },
}

export const NAVIGATION_TOOL_DEFINITIONS: readonly BuiltinToolDefinition[] = [
  NESSIE_LINK_TOOL_DEFINITION, NESSIE_HELP_TOOL_DEFINITION, NESSIE_OPEN_PAGE_TOOL_DEFINITION,
]
