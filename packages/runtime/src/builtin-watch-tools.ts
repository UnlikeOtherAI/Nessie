import { ARRIVAL_WATCH_DAYS, ARRIVAL_WATCH_SENDERS_MAX, ARRIVAL_WATCH_SOURCES } from '@nessie/schemas'

import type { BuiltinToolDefinition } from './builtin-tools-types.js'

/**
 * Arrival watches: "tell me when it arrives" (docs/standards/arrival-watches.md).
 * The Personal Assistant's, because a watch reads the person's own mail and
 * Slack and wakes in their own conversation with it.
 */
/**
 * Always active where it is offered (`tool-catalog.ts`), beside `schedule_task`: a
 * "tell me when it arrives" request that finds only the schedule tools sets up a
 * repeating check, which wakes a model on every tick instead of on the arrival.
 */
export const WATCH_FOR_TOOL_ID = 'watch_for'

export const WATCH_FOR_TOOL_DEFINITION: BuiltinToolDefinition = {
  id: WATCH_FOR_TOOL_ID,
  category: 'scheduling',
  summary: 'Wake here when an awaited email or Slack message arrives.',
  label: 'Watch For',
  personalAssistantOnly: true,
  description: 'For "tell me when … replies/arrives". Arrivals are matched by account, thread and sender '
    + 'without a model, so unrelated mail and messages cost nothing; a match wakes you here with instructions '
    + 'and references to read it. Email needs from or threadId (Gmail/Outlook); Slack needs conversationId, '
    + 'threadId or from. Ends once a wake tells the person (a match that is not it, left unsaid, keeps it '
    + 'watching) unless repeat, or after days, when the person is told. Link the result. '
    + 'Not for times: use schedule_task.',
  parameters: {
    type: 'object',
    properties: {
      label: { type: 'string', description: 'What the person waits for, in their words; shown on the watch.' },
      instructions: {
        type: 'string',
        description: 'What to do on arrival, e.g. summarise it in English. Include what is not it '
          + '(say nothing then).',
      },
      source: { type: 'string', enum: [...ARRIVAL_WATCH_SOURCES] },
      accountId: {
        type: 'string',
        description: 'email_account_list accountId, or the Slack connection. Omit when the person has one.',
      },
      from: {
        type: 'array',
        maxItems: ARRIVAL_WATCH_SENDERS_MAX,
        items: { type: 'string' },
        description: 'Email: addresses or @domain. Slack: member IDs (fromId in slack_messages_search). Any one matches.',
      },
      threadId: { type: 'string', description: 'Email thread (Gmail/Outlook) or Slack thread.' },
      conversationId: { type: 'string', description: 'Slack channel or DM id from slack_conversations_list.' },
      days: {
        type: 'integer',
        minimum: ARRIVAL_WATCH_DAYS.min,
        maximum: ARRIVAL_WATCH_DAYS.max,
        description: `How long to watch; default ${ARRIVAL_WATCH_DAYS.default}.`,
      },
      repeat: { type: 'boolean', description: 'Wake on every match until it ends, in a conversation of its own that does not see this chat.' },
    },
    required: ['label', 'instructions', 'source'],
  },
  safe: false,
}

export const LIST_WATCHES_TOOL_DEFINITION: BuiltinToolDefinition = {
  id: 'list_watches',
  category: 'scheduling',
  summary: 'List the person\'s arrival watches.',
  label: 'List Watches',
  personalAssistantOnly: true,
  description: 'The person\'s watches with you: what each waits for, its state and end date.',
  parameters: { type: 'object', properties: {} },
  safe: true,
}

export const STOP_WATCH_TOOL_DEFINITION: BuiltinToolDefinition = {
  id: 'stop_watch',
  category: 'scheduling',
  summary: 'Stop an arrival watch.',
  label: 'Stop Watch',
  personalAssistantOnly: true,
  description: 'Stop one of the person\'s watches by id (from list_watches).',
  parameters: {
    type: 'object',
    properties: { id: { type: 'string' } },
    required: ['id'],
  },
  safe: false,
}

export const WATCH_TOOL_DEFINITIONS: readonly BuiltinToolDefinition[] = [
  WATCH_FOR_TOOL_DEFINITION,
  LIST_WATCHES_TOOL_DEFINITION,
  STOP_WATCH_TOOL_DEFINITION,
]
