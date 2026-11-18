import { OutboxRequestRefMessageMetadataSchema } from '@nessie/schemas'

import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { postPointerCard } from './pointer-card.js'

/**
 * The one card a request gets in the conversation it came from
 * (docs/standards/clients-outbox.md → "Doorways"). It carries the request's id
 * only (`outboxRequestRef`); every reader's card reads the request back
 * through their own access, so its counts are never a snapshot. The text is
 * the same thing in words, for search, notifications and the agent's own
 * transcript; the agent knows the request by the id its tool returned.
 */
export const postOutboxRequestCard = (
  context: BuiltinToolRuntimeContext,
  request: { id: string; title: string },
): Promise<{ messageId: string } | null> => postPointerCard(context, {
  content: `Prepared messages for “${request.title}” wait in Clients › Outbox for a person to review and send.`,
  metadata: OutboxRequestRefMessageMetadataSchema.parse({
    outboxRequestRef: { requestId: request.id, schemaVersion: 1 },
  }),
})
