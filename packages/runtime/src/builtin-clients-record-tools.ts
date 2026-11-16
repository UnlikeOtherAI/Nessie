import type { BuiltinToolDefinition } from './builtin-tools-types.js'
import {
  CLIENTS_OUTCOMES_READ_TOOL_ID,
  CLIENTS_RECORD_TOOL_ID,
  COMMS_OUTCOMES_LIST_LIMIT,
  COMMS_RECORD_BOUNDS,
  ClientsOutcomesReadInputSchema,
  ClientsRecordInputSchema,
} from '@nessie/schemas'

/**
 * The customer run's closed form and the review's read of it
 * (docs/standards/clients-records.md). `clients_record` is a `clients`
 * builtin, so a customer's wake holds it through `clientsReplyRunHolds`; it
 * writes only to the conversation the run's replyToken names, and code applies
 * each entry. `clients_outcomes_read` only reads, and a customer's wake never
 * holds it.
 */
export const CLIENTS_RECORD_TOOL_DEFINITIONS: BuiltinToolDefinition[] = [
  {
    id: CLIENTS_RECORD_TOOL_ID, category: 'clients', label: 'Record How A Client Conversation Stands',
    summary: 'Record an outcome, a note, a return time, an alert or a proposed change on this conversation.',
    inputSchema: ClientsRecordInputSchema,
    description: 'Record how this conversation stands, on this customer’s own conversation. One entry per call. '
      + '`outcome` says where the customer is: interested, not_now, not_a_fit, wants_a_call, complaint, spam or '
      + 'other. `note` keeps one short fact for the team. `return_at` brings you back to this conversation at a '
      + 'time within 30 days. `notify` alerts the team without stopping your replies. `stage` and `follow_up` ask '
      + 'a person to approve a stage change or a next step. You cannot name another customer or record: this tool '
      + 'always writes to the conversation you are answering.',
    parameters: { type: 'object', required: ['replyToken', 'entry'], properties: {
      replyToken: { type: 'string', description: 'The current replyToken from clients_read.' },
      entry: {
        type: 'object', required: ['kind'],
        description: 'One entry. Give kind and only the fields that kind uses.',
        properties: {
          kind: { type: 'string', enum: ['outcome', 'note', 'return_at', 'notify', 'stage', 'follow_up'] },
          outcome: { type: 'string', enum: ['interested', 'not_now', 'not_a_fit', 'wants_a_call', 'complaint',
            'spam', 'other'], description: 'For outcome.' },
          text: { type: 'string', maxLength: COMMS_RECORD_BOUNDS.noteCharacters,
            description: 'For note: one short fact, in the team’s language.' },
          at: { type: 'string', description: 'For return_at: an ISO time with offset, 5 minutes to 30 days ahead.' },
          reason: { type: 'string', enum: ['hot_lead', 'complaint', 'needs_review'], description: 'For notify.' },
          stage: { type: 'string', maxLength: COMMS_RECORD_BOUNDS.stageCharacters,
            description: 'For stage: the stage’s name as the team uses it.' },
          assigneeUserId: { type: 'string', description: 'For follow_up: a person who answers this channel.' },
          dueDate: { type: 'string', description: 'For follow_up: YYYY-MM-DD.' },
          title: { type: 'string', maxLength: COMMS_RECORD_BOUNDS.titleCharacters, description: 'For follow_up.' },
        },
      },
    } }, safe: false, sharedAgentOnly: true,
  },
  {
    id: CLIENTS_OUTCOMES_READ_TOOL_ID, category: 'clients', label: 'Read Client Conversation Outcomes',
    summary: 'Count the outcomes customer conversations recorded, or list the conversations behind a count.',
    inputSchema: ClientsOutcomesReadInputSchema,
    description: 'What the agents on your Clients channels recorded with clients_record. view counts (default) '
      + 'returns outcome counts per channel and period; view list returns the conversations behind one count, '
      + 'newest first, with a nextCursor. Filter by endpointId and outcome; since and until bound the time '
      + '(default the last seven days). Only the channels you were added to are read.',
    parameters: { type: 'object', properties: {
      view: { type: 'string', enum: ['counts', 'list'] },
      since: { type: 'string', description: 'ISO time with offset.' },
      until: { type: 'string', description: 'ISO time with offset.' },
      period: { type: 'string', enum: ['day', 'week', 'total'], description: 'For counts. Default total.' },
      endpointId: { type: 'string', description: 'Exact Clients channel ID.' },
      outcome: { type: 'string', enum: ['interested', 'not_now', 'not_a_fit', 'wants_a_call', 'complaint',
        'spam', 'other'] },
      limit: { type: 'integer', minimum: 1, maximum: COMMS_OUTCOMES_LIST_LIMIT, description: 'For list.' },
      cursor: { type: 'string', description: 'For list: nextCursor from the previous page.' },
    } }, safe: true, sharedAgentOnly: true,
  },
]
