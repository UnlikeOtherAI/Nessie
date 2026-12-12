import type { PrismaClient } from '@prisma/client'
import { enqueueQueueJob } from '@nessie/db'
import { SMS_RECEIPT_TOPIC } from './sms-receipt-intake.js'

/** Repair the missing projection, including receipts already processed by the former admission gate.
 * No receipt, queue failure or history cursor is reset. Each attempt reuses the original allocation.
 */
export const sweepSmsInboxRecovery = async (prisma: PrismaClient, input: {
  accountSid: string
  limit?: number
  now?: Date
  log?: (receiptId: string, error: unknown) => void
}) => {
  // A fresh bounded repair job can recover a formerly exhausted attempt without editing it.
  const retryWindow = Math.floor((input.now ?? new Date()).getTime() / 3600000).toString()
  const receipts = await prisma.$queryRaw<{ id: string }[]>`
    SELECT r.id FROM sms_receipts r
    JOIN sms_allocations a ON a.id = r.allocation_id
    JOIN sms_numbers n ON n.id = a.number_id
    JOIN comms_endpoints e ON e.id = a.endpoint_id
    WHERE r.kind = 'inbound' AND r.account_sid = ${input.accountSid}
      AND n.account_sid = r.account_sid AND a.ended_at IS NULL
      AND n.status IN ('setup', 'active', 'paused') AND e.status IN ('active', 'read_only')
      AND r.personal_owner_sub IS NOT DISTINCT FROM CASE WHEN a.messaging_shared_at IS NOT NULL
        AND (r.fields->>'nessieOccurredAt')::timestamptz >= a.messaging_shared_at THEN NULL ELSE a.personal_owner_sub END
      AND (r.sender_admission_status IS DISTINCT FROM 'admitted' OR r.fields->>'nessieRecovered' = 'true')
      AND NOT EXISTS (SELECT 1 FROM comms_messages m JOIN comms_streams s ON s.id = m.stream_id
        WHERE s.endpoint_id = e.id AND m.provider_message_id = r.message_sid)
      AND NOT EXISTS (SELECT 1 FROM messages m JOIN threads t ON t.id = m.thread_id
        JOIN channels c ON c.id = t.channel_id
        WHERE c.organization_id = e.organization_id AND c.team_id = e.team_id
          AND t.metadata->>'personalSmsAllocationId' = a.id::text
          AND m.client_message_id IN ('sms-inbox:' || r.id, 'personal-sms:' || r.id || ':inbound'))
      AND NOT EXISTS (SELECT 1 FROM queue_jobs q
        WHERE q.idempotency_key = 'sms-inbox-recovery:' || r.id || ':' || ${retryWindow})
    ORDER BY r.received_at, r.id LIMIT ${input.limit ?? 100}`
  let queued = 0
  for (const { id } of receipts) {
    try {
      if (await enqueueQueueJob(prisma, { topic: SMS_RECEIPT_TOPIC,
        payload: { receiptId: id, recoverInbox: true },
        idempotencyKey: `sms-inbox-recovery:${id}:${retryWindow}`, maxAttempts: 24 })) queued++
    } catch (error) { input.log?.(id, error) }
  }
  return { due: receipts.length, queued }
}
