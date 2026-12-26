import type { OutboxMessage } from '@nessie/schemas'
import type { Prisma } from '@prisma/client'
import { outboxEmailAddressingFor, outboxEmailRecipients } from './email-addressing.js'
import { OutboxError, type OutboxScope } from './errors.js'
import { checkReviewedRecipients } from './followup-transport.js'
import {
  lockOutboxItem, outboxSendableEndpoints, requireOutboxRevision, requireOutboxStatus, type OutboxItemRow,
} from './rows.js'

/** Use the exact reviewed To and Cc for publication, scheduling and immediate delivery. */
export const reviewOutboxDelivery = async (
  tx: Prisma.TransactionClient, scope: OutboxScope, row: OutboxItemRow, message: OutboxMessage,
) => {
  const addressing = await outboxEmailAddressingFor(tx, scope, row, message)
  const endpointId = addressing?.emailSenderEndpointId ?? row.endpointId
  if (!(await outboxSendableEndpoints(tx, scope, [endpointId])).has(endpointId)) {
    throw new OutboxError('OUTBOX_SENDER_UNAVAILABLE', 'You cannot send from this channel')
  }
  const recipients = addressing && outboxEmailRecipients(addressing, row.recipientAddress)
  await checkReviewedRecipients(tx, row, scope.userId, endpointId, recipients)
  return { addressing, endpointId, recipients }
}

/** Public links can be created before the claim. Check again under the lock
 * after media validation. The later claim must still repeat its own checks. */
export const admitOutboxMediaPublication = async (
  tx: Prisma.TransactionClient, scope: OutboxScope, id: string,
  input: { expectedRevision: number; message: OutboxMessage },
): Promise<void> => {
  const row = await lockOutboxItem(tx, scope, id)
  requireOutboxStatus(row, ['to_review', 'scheduled'])
  requireOutboxRevision(row, input.expectedRevision)
  await reviewOutboxDelivery(tx, scope, row, input.message)
}
