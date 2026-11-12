import { randomUUID } from 'node:crypto'
import { Prisma, type PrismaClient } from '@prisma/client'
import {
  OUTREACH_LIMITS,
  type NewsletterConsent,
  type OutreachPurpose,
  type OutreachSkipReason,
} from '@nessie/schemas'

import type { OutreachDb } from './errors.js'
import { outreachConsentSkip, outreachHardStops } from './stops.js'

/**
 * The recipient rows of a send, as its ledger (docs/standards/outreach.md →
 * "Delivery"). A row is `sending` under one claim — the instant Postgres
 * wrote into `claimed_at` — and every later write names that claim, so a
 * worker that lost its rows to the horizon writes nothing. The send key is
 * written onto the row, under the claim, before the channel's sender is
 * called, and it is the `CommsMessage.clientRequestId` the sender writes: a
 * row whose key has a message under it may have left, and is never sent again.
 */

export const OUTREACH_UNKNOWN_OUTCOME = 'OUTREACH_OUTCOME_UNKNOWN'

export type OutreachClaim = {
  id: string
  batchId: string
  /** The claim: `claimed_at` exactly as Postgres wrote it. */
  claimedAt: string
  address: string
  name: string
  language: string
  fields: Prisma.JsonValue
  contactId: string | null
  authorityId: string | null
  providerRecordId: string | null
}

/**
 * `pending` → `sending` for one slice, in one statement, `FOR UPDATE SKIP
 * LOCKED`: two replicas never hold the same row (horizontal-scaling invariant
 * 2). Nothing is claimed for a batch that is not sending, is being cancelled,
 * or whose current authority is not the epoch the job carries.
 */
export const claimOutreachRecipients = async (
  prisma: PrismaClient,
  input: { authorityEpochId: string; batchId: string; limit: number },
): Promise<OutreachClaim[]> => prisma.$queryRaw<OutreachClaim[]>(Prisma.sql`
  WITH picked AS (
    SELECT r.id FROM outreach_recipients r
     WHERE r.batch_id = ${input.batchId}::uuid AND r.state = 'pending' AND r.send_key IS NULL
       AND r.claimed_at IS NULL
       AND EXISTS (SELECT 1 FROM outreach_batches b WHERE b.id = ${input.batchId}::uuid AND b.status = 'sending'
         AND b.cancel_requested_at IS NULL AND b.current_authority_id = ${input.authorityEpochId}::uuid)
     ORDER BY r.id
     LIMIT ${input.limit}
     FOR UPDATE OF r SKIP LOCKED
  )
  UPDATE outreach_recipients r SET state = 'sending', claimed_at = now()
    FROM picked WHERE r.id = picked.id
  RETURNING r.id, r.batch_id AS "batchId", r.claimed_at::text AS "claimedAt", r.address, r.name, r.language,
    r.fields, r.contact_id AS "contactId", r.authority_id AS "authorityId",
    r.provider_record_id AS "providerRecordId"
`).then((rows) => rows.sort((left, right) => (left.id < right.id ? -1 : 1)))

/**
 * Writes the send key a message goes out under, and in doing so asks whether
 * the claim is still this worker's, inside its window, and the batch still
 * sending under this epoch and not being cancelled. Null means: do not send.
 */
export const stampOutreachSendKey = async (
  db: OutreachDb,
  claim: Pick<OutreachClaim, 'batchId' | 'claimedAt' | 'id'>,
  authorityEpochId: string,
): Promise<string | null> => {
  const sendKey = randomUUID()
  const rows = await db.$queryRaw<Array<{ id: string }>>(Prisma.sql`
    UPDATE outreach_recipients SET send_key = ${sendKey}::uuid
     WHERE id = ${claim.id}::uuid AND state = 'sending' AND claimed_at = ${claim.claimedAt}::timestamp
       AND send_key IS NULL
       AND claimed_at > now() - (${OUTREACH_LIMITS.staleClaimMs} * interval '1 millisecond')
       AND EXISTS (SELECT 1 FROM outreach_batches b WHERE b.id = ${claim.batchId}::uuid AND b.status = 'sending'
         AND b.cancel_requested_at IS NULL AND b.current_authority_id = ${authorityEpochId}::uuid)
    RETURNING id
  `)
  return rows.length === 1 ? sendKey : null
}

/**
 * The second look, as each row is claimed: the hard stops again, and for
 * marketing whether the CRM consent the worker read for the records just now
 * (`consent`, by recipient id) was declined since. A hit is settled
 * `skipped`, never sent.
 */
export const outreachSecondLook = async (
  db: OutreachDb,
  batch: { audience: unknown; channel: string; endpointId: string; id: string; purpose: string; teamId: string },
  claims: readonly Pick<OutreachClaim, 'address' | 'authorityId' | 'id'>[],
  now: Date,
  consent: ReadonlyMap<string, NewsletterConsent | null>,
): Promise<Map<string, OutreachSkipReason>> => {
  const stops = await outreachHardStops(db, batch, claims.map((claim) => claim.address), now)
  const skips = new Map<string, OutreachSkipReason>()
  for (const claim of claims) {
    const stop = stops.get(claim.address)
    // Consent was confirmed when the audience was read; the second look asks only whether it was withdrawn
    // since. A record the worker could not read again keeps the answer it had.
    const current = consent.get(claim.id)
    const consentSkip = current && outreachConsentSkip(batch.purpose as OutreachPurpose, current) === 'declined'
      ? 'declined' : null
    if (stop) skips.set(claim.id, stop)
    else if (consentSkip) skips.set(claim.id, consentSkip)
  }
  return skips
}

/**
 * Claimed rows the sender refused before anything left go back to `pending`
 * under no key; the next turn gives them a new one.
 */
export const releaseOutreachClaims = async (
  db: OutreachDb,
  input: { batchId: string; claimedAt: string; ids: readonly string[] },
): Promise<number> => {
  if (input.ids.length === 0) return 0
  return db.$executeRaw(Prisma.sql`
    UPDATE outreach_recipients SET state = 'pending', claimed_at = NULL, send_key = NULL
     WHERE id = ANY(${[...input.ids]}::uuid[]) AND batch_id = ${input.batchId}::uuid AND state = 'sending'
       AND claimed_at = ${input.claimedAt}::timestamp
  `)
}

/**
 * Claims past the horizon belong to a worker that is gone. One whose send key
 * has a message under it may have reached the provider: its outcome is not
 * known, and it is never sent again. One without was never offered to a
 * sender and returns to `pending`.
 */
export const settleStaleOutreachClaims = async (
  prisma: PrismaClient, batchId: string,
): Promise<{ released: number; unknown: number }> => prisma.$transaction(async tx => {
  await tx.$queryRaw`SELECT id FROM outreach_batches WHERE id = ${batchId}::uuid FOR UPDATE`
  // Sender reservation uses this same batch -> recipient order. Read messages
  // in the following statement, after any winning reservation has committed.
  const locked = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
    SELECT id FROM outreach_recipients WHERE batch_id = ${batchId}::uuid AND state = 'sending'
      AND claimed_at < now() - (${OUTREACH_LIMITS.staleClaimMs} * interval '1 millisecond')
    FOR UPDATE SKIP LOCKED
  `)
  if (!locked.length) return { released: 0, unknown: 0 }
  const rows = await tx.$queryRaw<Array<{ released: number; unknown: number }>>(Prisma.sql`
    WITH stale AS (
      SELECT r.id, m.id AS message_id, m.conversation_id FROM outreach_recipients r
        LEFT JOIN comms_messages m ON r.send_key IS NOT NULL AND m.client_request_id = r.send_key
       WHERE r.id = ANY(${locked.map(row => row.id)}::uuid[])
    ), lost AS (
      UPDATE outreach_recipients r SET state = 'unknown', claimed_at = NULL, sent_at = now(),
        failure = ${OUTREACH_UNKNOWN_OUTCOME}, message_id = stale.message_id, conversation_id = stale.conversation_id
        FROM stale WHERE r.id = stale.id AND stale.message_id IS NOT NULL
      RETURNING r.id, stale.message_id
    ), linked AS (
      UPDATE comms_messages m SET outreach_recipient_id = lost.id
        FROM lost WHERE m.id = lost.message_id AND m.outreach_recipient_id IS NULL
      RETURNING m.id
    ), unsent AS (
      UPDATE outreach_recipients r SET state = 'pending', claimed_at = NULL, send_key = NULL
        FROM stale WHERE r.id = stale.id AND stale.message_id IS NULL
      RETURNING r.id
    ), counted AS (
      SELECT (SELECT count(*) FROM lost)::int AS unknown, (SELECT count(*) FROM unsent)::int AS released,
        (SELECT count(*) FROM linked)::int AS linked
    ), moved AS (
      UPDATE outreach_batches b SET unknown_count = b.unknown_count + counted.unknown, updated_at = now()
        FROM counted WHERE b.id = ${batchId}::uuid AND counted.unknown > 0
      RETURNING b.id
    )
    SELECT counted.unknown, counted.released FROM counted
  `)
  return rows[0] ?? { released: 0, unknown: 0 }
})
