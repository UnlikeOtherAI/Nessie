import type { BuiltinToolDefinition } from './builtin-tools-types.js'

/**
 * Slack tools over the messages Nessie imports from the requesting person's
 * own Slack connection (`@nessie/comms-slack`, docs/standards/comms-connector.md).
 * They read the `CommsEvent` store, never Slack itself, so what an agent can
 * see is exactly what the person's sign-in imported: the conversations they
 * chose to sync, latest version of each message, deletions left out.
 *
 * Like the Gmail tools they carry `requiresExplicitGrant`: an owner grants the
 * bundle per agent, and the Personal Assistant holds it. Every read feeds the
 * run's disclosure sink with the person's own scope, so an answer built from
 * their Slack is restricted to them unless they share it in their own turn.
 *
 * There is no posting tool: the Slack app's user token is requested without
 * `chat:write` (`api/src/routes/comms/oauth-config.ts`).
 */

export const SLACK_CONVERSATIONS_LIST_TOOL_ID = 'slack_conversations_list'
export const SLACK_MESSAGES_SEARCH_TOOL_ID = 'slack_messages_search'
export const SLACK_THREAD_READ_TOOL_ID = 'slack_thread_read'

export const SLACK_TOOL_DEFINITIONS: BuiltinToolDefinition[] = [
  {
    id: SLACK_CONVERSATIONS_LIST_TOOL_ID,
    category: 'email-calendar',
    summary: "List the requesting person's Slack channels and direct messages.",
    label: 'List Slack Conversations',
    requiresExplicitGrant: true,
    safe: true,
    description:
      'List the Slack channels, direct messages and group messages of the requesting person’s connected Slack '
      + 'workspace, with each one’s id, name, kind and whether Nessie imports its messages. Only imported '
      + 'conversations can be searched or read.',
    parameters: { type: 'object', properties: {} },
  },
  {
    id: SLACK_MESSAGES_SEARCH_TOOL_ID,
    category: 'email-calendar',
    summary: "Search the requesting person's imported Slack messages.",
    label: 'Search Slack Messages',
    requiresExplicitGrant: true,
    safe: true,
    description:
      'Search the Slack messages Nessie has imported from the requesting person’s connected workspace, newest '
      + 'first, with each message’s conversation, sender, time, text, thread id and link. `query` matches words '
      + 'in the text; leave it out to list the latest messages. Narrow with `conversationId` from '
      + 'slack_conversations_list and `since`. Read a whole thread with slack_thread_read.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Text the message contains. Omit for the latest messages.' },
        conversationId: { type: 'string', description: 'Only this channel or direct message.' },
        since: { type: 'string', description: 'Only messages sent at or after this ISO 8601 time.' },
        limit: { type: 'integer', minimum: 1, maximum: 50, description: 'How many messages to return. Defaults to 20.' },
      },
    },
  },
  {
    id: SLACK_THREAD_READ_TOOL_ID,
    category: 'email-calendar',
    summary: 'Read one imported Slack thread in full.',
    label: 'Read Slack Thread',
    requiresExplicitGrant: true,
    safe: true,
    description:
      'Read one Slack thread from the requesting person’s imported messages: the first message and every reply, '
      + 'oldest first. Use the conversation id and thread id from slack_messages_search.',
    parameters: {
      type: 'object',
      properties: {
        conversationId: { type: 'string', description: 'The channel or direct message the thread is in.' },
        threadId: { type: 'string', description: 'The thread id, which is the first message’s id.' },
      },
      required: ['conversationId', 'threadId'],
    },
  },
]
