import type { BuiltinToolDefinition } from './builtin-tools-types.js'

/**
 * `event_result_submit` (docs/standards/internal-events.md → "Results"): how a
 * run woken by an internal event that takes a result hands it back. Offered
 * only to such a run — every other run withholds it
 * (`resolveWithheldRunToolIds`) — and valid once per delivery: the handler
 * validates the result against the event's own schema, writes it on the
 * delivery with a conditional update, and hands it to the event's source in
 * the same transaction.
 */

export const EVENT_RESULT_SUBMIT_TOOL_ID = 'event_result_submit'

export const EVENT_RESULT_SUBMIT_TOOL_DEFINITION: BuiltinToolDefinition = {
  id: EVENT_RESULT_SUBMIT_TOOL_ID,
  category: 'conversation',
  summary: 'Hand the result of this wake back to the event that asked for it.',
  label: 'Submit Event Result',
  description:
    'Submit the result the internal event that woke you asks for, once, when you are done. '
    + 'The result must have the shape the kickoff\'s Answering section describes; a second call for the same wake is refused.',
  parameters: {
    type: 'object',
    properties: {
      result: {
        type: 'object',
        description: 'The result, in the shape the kickoff\'s Answering section describes.',
      },
    },
    required: ['result'],
  },
  // It writes the delivery's one result and may hand it to the event's source.
  safe: false,
}
