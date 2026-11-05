import { CLIENTS_SERVICE_RESULT_TOOL_ID, COMMS_SERVICE_LIMITS } from '@nessie/schemas'

import type { BuiltinToolDefinition } from './builtin-tools-types.js'

/**
 * `clients_service_result` (docs/standards/clients-services.md → "The service
 * run"): the one way a `clients.service` run speaks. Offered only to such a
 * run — every other run withholds it (`resolveWithheldRunToolIds`) and the
 * handler refuses it — and valid once per request: the handler stamps the
 * request with a conditional update, writes the internal note and queues the
 * customer reply wake in the same transaction.
 *
 * Its category is `conversation`, not `clients`, so a customer's wake, which
 * holds every Clients tool, can never hold it.
 */
export const CLIENTS_SERVICE_RESULT_TOOL_DEFINITION: BuiltinToolDefinition = {
  id: CLIENTS_SERVICE_RESULT_TOOL_ID,
  category: 'conversation',
  summary: 'Report the result of the customer service this run carried out.',
  label: 'Report Service Result',
  description:
    'Report what happened, once, when the service is finished. outcome is "done" when it worked, '
    + '"not_possible" when the system said no (fully booked, no such order), and "needs_person" when a '
    + 'colleague has to take over. summary is what the customer should be told, in plain words; reference '
    + 'is a booking or order number they can quote. A second call is refused.',
  parameters: {
    type: 'object',
    properties: {
      outcome: { type: 'string', enum: ['done', 'not_possible', 'needs_person'] },
      summary: {
        type: 'string',
        description: `What to tell the customer, at most ${COMMS_SERVICE_LIMITS.resultSummaryCharacters} characters.`,
      },
      reference: {
        type: 'string',
        description: `A booking or order number, at most ${COMMS_SERVICE_LIMITS.resultReferenceCharacters} characters.`,
      },
    },
    required: ['outcome', 'summary'],
  },
  // It settles the request and wakes the customer's conversation.
  safe: false,
}
