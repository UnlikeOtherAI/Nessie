import type { Prisma } from '@prisma/client'
import { enqueueQueueJob } from '@nessie/db'
import { COMMS_CRM_SUGGESTION_REVIEW_TOPIC } from '@nessie/schemas'

/** Committed with a newly stored Clients message, never with a replay. */
export const queueCommsCrmSuggestionReview = (
  tx: Prisma.TransactionClient, messageId: string, revision?: string,
): Promise<unknown> => enqueueQueueJob(tx, {
  topic: COMMS_CRM_SUGGESTION_REVIEW_TOPIC,
  idempotencyKey: `comms-crm-suggestion-review:${messageId}${revision ? `:${revision}` : ''}`,
  payload: { messageId },
  maxAttempts: 12,
})
