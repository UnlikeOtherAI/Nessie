import { LIVE_PROGRESS_TICKETS_MAX } from '@nessie/schemas'

import type { BuiltinToolDefinition } from './builtin-tools-types.js'

/**
 * Live progress on the person's phone (docs/standards/live-progress.md). It
 * takes no words from the model: what the phone shows is read from the
 * checklist or the tickets themselves, by the server, for as long as they move.
 */
export const LIVE_PROGRESS_TOOL_DEFINITIONS: readonly BuiltinToolDefinition[] = [
  {
    id: 'live_progress_start',
    category: 'conversation',
    summary: 'Show live progress of a piece of work on the person\'s phone until it is done.',
    label: 'Start Live Progress',
    description: 'For "give me live progress on …", "keep me posted on my phone". Puts a notification on the phone '
      + 'of the person asking that stays on the Lock Screen and moves by itself until the work ends. '
      + 'Name what it follows: todoId, the checklist you do the work from (none yet: todo_start one first), or '
      + 'ticketIds, tickets of theirs. Nessie reads both every few seconds, also between your turns, so never '
      + 'schedule or post updates for it; only keep your checklist\'s steps and counts current.',
    parameters: {
      type: 'object',
      properties: {
        todoId: { type: 'string', format: 'uuid', description: 'Your checklist for this work; omit ticketIds.' },
        ticketIds: {
          type: 'array', minItems: 1, maxItems: LIVE_PROGRESS_TICKETS_MAX, items: { type: 'string', format: 'uuid' },
          description: 'Tickets to follow together; an epic counts its own tickets. Omit todoId.',
        },
      },
    },
    safe: false,
  },
  {
    id: 'live_progress_stop',
    category: 'conversation',
    summary: 'Take live progress off the person\'s phone.',
    label: 'Stop Live Progress',
    description: 'Ends what you started with live_progress_start for the person asking: one by id, or all without. '
      + 'Finished work ends by itself.',
    parameters: { type: 'object', properties: { id: { type: 'string', format: 'uuid' } } },
    safe: false,
  },
]
