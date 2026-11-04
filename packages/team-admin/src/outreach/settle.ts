import { Prisma } from '@prisma/client'
import {
  OUTREACH_LIMITS,
  type OutreachBatchStatus,
  type OutreachPauseReason,
  type OutreachSkipReason,
} from '@nessie/schemas'

import type { OutreachDb } from './errors.js'
import type { OutreachClaim } from './claims.js'

/**
 * What a send's answer makes of its recipient row and its batch
 * (docs/standards/outreach.md → "Settle from the answer"). The table is one
 * pure function so the worker, the tests and the standard read the same
 * mapping; the writes after it name the claim, so a worker that lost its
 * rows writes nothing.
 */

/** What the channel's sender answered for one recipient. */
export type OutreachSendOutcome =
  | { kind: 'sent'; conversationId: string; messageId: string }
  /** The sender threw: its code, and the provider's code on the message it settled when there is one. */
  | { kind: 'refused'; code: string; deliveryErrorCode?: string | null }

export type OutreachSettlement =
  | { to: 'sent' }
  | { to: 'unknown'; failure: string }
  | { to: 'failed'; failure: string }
  | { to: 'skipped'; reason: OutreachSkipReason }
  /** Nothing left: the row goes back to `pending`, and the batch pauses when the sender cannot go on. */
  | { to: 'pending'; pause: { reason: OutreachPauseReason; retryMs: number | null } | null }

/** Refusals raised before anything was handed to a provider, and the pause each one means. */
export const OUTREACH_RELEASE_CODES: Readonly<Record<string, OutreachPauseReason | null>> = {
  BILLING_SMS_INSUFFICIENT_CREDITS: 'credits',
  // The mailbox's own refusals before SMTP was offered anything: the account cannot send, or needs a person.
  CAPABILITY_UNSUPPORTED: 'senderUnavailable',
  CONVERSATION_CHANGED: null,
  FORBIDDEN: 'authorization',
  NEEDS_REAUTHORIZATION: 'senderUnavailable',
  NOT_FOUND: 'senderUnavailable',
  PREPAID_AUTHORIZATION_REQUIRED: 'senderUnavailable',
  PREPAID_DISPATCH_UNAVAILABLE: 'senderUnavailable',
  PREPAID_SCOPE_CHANGED: 'senderUnavailable',
  PREPAID_UNAVAILABLE: 'senderUnavailable',
  REPLY_LIMIT_REACHED: null,
  REPLY_UNAVAILABLE: 'senderUnavailable',
  /** The worker's own: the sender failed in a way that is no refusal, and its key left no message that went. */
  SENDER_FAULT: 'senderUnavailable',
}

/** Refusals that settle the row for good without anything having left. */
const FINAL_CODES: Readonly<Record<string, OutreachSettlement>> = {
  ADDRESS_INVALID: { reason: 'no_address', to: 'skipped' },
  MESSAGE_TOO_LONG: { failure: 'MESSAGE_TOO_LONG', to: 'failed' },
}

/** Twilio 21610: the number replied STOP at the provider. The sender has already written the stop. */
const PROVIDER_OPTED_OUT = 'TWILIO_21610'

const PAUSE_RETRY: Record<OutreachPauseReason, number | null> = {
  authorization: null,
  credits: null,
  providerLimit: null,
  senderUnavailable: OUTREACH_LIMITS.senderRetryMs,
}

export const outreachSettlementFor = (outcome: OutreachSendOutcome): OutreachSettlement => {
  if (outcome.kind === 'sent') return { to: 'sent' }
  if (outcome.code === 'PROVIDER_REJECTED') {
    return outcome.deliveryErrorCode === PROVIDER_OPTED_OUT ? { reason: 'opted_out', to: 'skipped' }
      : { failure: outcome.deliveryErrorCode ?? outcome.code, to: 'failed' }
  }
  if (outcome.code in OUTREACH_RELEASE_CODES) {
    const reason = OUTREACH_RELEASE_CODES[outcome.code] ?? null
    return { pause: reason ? { reason, retryMs: PAUSE_RETRY[reason] } : null, to: 'pending' }
  }
  const final = FINAL_CODES[outcome.code]
  if (final) return final
  // DELIVERY_UNKNOWN, a lost claim on the prepaid hold, or anything this table does not know: it may have
  // left, and a message is never sent twice on a guess.
  return { failure: outcome.code === 'DELIVERY_UNKNOWN' ? outcome.code : `UNKNOWN:${outcome.code}`.slice(0, 200),
    to: 'unknown' }
}

const COUNT_COLUMN = {
  failed: Prisma.sql`failed_count = failed_count + 1`,
  sent: Prisma.sql`sent_count = sent_count + 1`,
  skipped: Prisma.sql`skipped_count = skipped_count + 1`,
  unknown: Prisma.sql`unknown_count = unknown_count + 1`,
} as const

/**
 * Settles one claimed row from its answer, moving its batch's count in the
 * same statement, recipient row before batch row. A settled `pending` is a
 * release; its pause, if any, is the caller's `pauseOutreachBatch`.
 */
export const settleOutreachRecipient = async (
  db: OutreachDb,
  claim: Pick<OutreachClaim, 'batchId' | 'claimedAt' | 'id'>,
  settlement: OutreachSettlement,
  sent?: { conversationId: string | null; messageId: string | null },
): Promise<boolean> => {
  const mine = Prisma.sql`id = ${claim.id}::uuid AND batch_id = ${claim.batchId}::uuid AND state = 'sending'
    AND claimed_at = ${claim.claimedAt}::timestamp`
  if (settlement.to === 'pending') {
    return (await db.$executeRaw(Prisma.sql`
      UPDATE outreach_recipients SET state = 'pending', claimed_at = NULL, send_key = NULL WHERE ${mine}
    `)) === 1
  }
  const failure = settlement.to === 'failed' || settlement.to === 'unknown' ? settlement.failure : null
  const skipReason = settlement.to === 'skipped' ? settlement.reason : null
  const left = settlement.to === 'sent' || settlement.to === 'unknown'
  const rows = await db.$queryRaw<Array<{ id: string }>>(Prisma.sql`
    WITH moved AS (
      UPDATE outreach_recipients SET state = ${settlement.to}, claimed_at = NULL, failure = ${failure},
        skip_reason = ${skipReason}, sent_at = CASE WHEN ${left} THEN now() ELSE sent_at END,
        message_id = ${sent?.messageId ?? null}::uuid, conversation_id = ${sent?.conversationId ?? null}::uuid
       WHERE ${mine}
      RETURNING id, message_id
    ), linked AS (
      UPDATE comms_messages m SET outreach_recipient_id = moved.id
        FROM moved WHERE m.id = moved.message_id AND m.outreach_recipient_id IS NULL
      RETURNING m.id
    )
    UPDATE outreach_batches SET ${COUNT_COLUMN[settlement.to]}, updated_at = now()
     WHERE id = ${claim.batchId}::uuid AND EXISTS (SELECT 1 FROM moved)
    RETURNING id
  `)
  return rows.length === 1
}

/**
 * Pauses a batch that is sending under this epoch. A pause with no `until`
 * waits for a person's Resume; one with an `until` is revived by the worker.
 */
export const pauseOutreachBatch = async (
  db: OutreachDb,
  input: { authorityEpochId: string; batchId: string; reason: OutreachPauseReason; until: Date | null },
): Promise<boolean> => (await db.outreachBatch.updateMany({
  where: { cancelRequestedAt: null, currentAuthorityId: input.authorityEpochId, id: input.batchId, status: 'sending' },
  data: { pauseReason: input.reason, pausedUntil: input.until, status: 'paused' },
})).count === 1

/**
 * A paused batch whose wait is over goes back to sending. Only the waits the
 * worker owns revive by themselves; credit and authorization wait for a person.
 * Returns the epoch to send under, or null when nothing was revived.
 */
export const reviveOutreachBatch = async (db: OutreachDb, batchId: string, now: Date = new Date()):
Promise<string | null> => {
  const rows = await db.$queryRaw<Array<{ current_authority_id: string }>>(Prisma.sql`
    UPDATE outreach_batches SET status = 'sending', pause_reason = NULL, paused_until = NULL, updated_at = now()
     WHERE id = ${batchId}::uuid AND status = 'paused' AND cancel_requested_at IS NULL
       AND pause_reason IN ('providerLimit', 'senderUnavailable')
       AND paused_until IS NOT NULL AND paused_until <= ${now.toISOString()}::timestamp
       AND current_authority_id IS NOT NULL
    RETURNING current_authority_id
  `)
  return rows[0]?.current_authority_id ?? null
}

/**
 * Ends a batch whose rows are all settled: `sent` when nobody is waiting, or
 * `cancelled` once a cancel was asked and the rows in flight have finished —
 * the ones still waiting are then settled as skipped. Returns the new status,
 * or null while something is still in flight or waiting.
 */
export const finishOutreachBatchIfSettled = async (db: OutreachDb, batchId: string, now: Date = new Date()):
Promise<Extract<OutreachBatchStatus, 'cancelled' | 'sent'> | null> => {
  const rows = await db.$queryRaw<Array<{ status: 'cancelled' | 'sent' }>>(Prisma.sql`
    WITH batch AS (
      SELECT id, cancel_requested_at IS NOT NULL AS cancelling FROM outreach_batches
       WHERE id = ${batchId}::uuid AND status IN ('sending', 'paused')
         AND NOT EXISTS (SELECT 1 FROM outreach_recipients r
           WHERE r.batch_id = ${batchId}::uuid AND r.state = 'sending')
       FOR UPDATE
    ), done AS (
      SELECT id, cancelling FROM batch
       WHERE cancelling OR NOT EXISTS (
         SELECT 1 FROM outreach_recipients r WHERE r.batch_id = ${batchId}::uuid AND r.state = 'pending')
    ), skipped AS (
      UPDATE outreach_recipients r SET state = 'skipped', skip_reason = 'cancelled'
        FROM done WHERE r.batch_id = done.id AND done.cancelling AND r.state = 'pending'
      RETURNING r.id
    )
    UPDATE outreach_batches b SET status = CASE WHEN done.cancelling THEN 'cancelled' ELSE 'sent' END,
      completed_at = ${now.toISOString()}::timestamp, pause_reason = NULL, paused_until = NULL,
      skipped_count = b.skipped_count + (SELECT count(*) FROM skipped)::int, updated_at = now()
      FROM done WHERE b.id = done.id
    RETURNING b.status
  `)
  return rows[0]?.status ?? null
}
