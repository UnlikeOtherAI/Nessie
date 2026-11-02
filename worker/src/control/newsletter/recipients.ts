import { Prisma, type PrismaClient } from '@prisma/client'

import { NEWSLETTER_SEND_WINDOW_MS, NEWSLETTER_STALE_CLAIM_MS } from './pacing.js'

/**
 * The recipient rows of a send, as its ledger: the only statements that move
 * a row between `pending`, `sending` and its settled states
 * (docs/standards/newsletter.md → "Sending").
 *
 * One rule holds them together. A row is `sending` under one claim — the
 * instant Postgres wrote into `claimed_at` — and every later write names that
 * claim, so a worker that lost its rows to the horizon writes nothing. The
 * Message-ID is written onto the row, under the claim, before the message is
 * handed over. So an abandoned `sending` row without one was never offered to
 * a mail server and may go back to `pending`; one with it may have been, and
 * only the worker holding the claim — which knows what the server said — may
 * send it back.
 *
 * Every statement that settles a row moves its campaign's counts in the same
 * statement, locking the recipient's row before the campaign's. `sent_count`
 * counts the rows `sent` or `bounced` — every copy a mail server accepted, or
 * refused because the address takes no mail — so delivered is sent less
 * bounced; `bounced_count` and `failed_count` count their states.
 */

type Db = PrismaClient | Prisma.TransactionClient

export type ClaimedRecipient = {
  attemptId: string
  authorityEpochId: string
  authorityId: string
  /** The claim: `claimed_at` exactly as Postgres wrote it. */
  claimedAt: string
  email: string
  id: string
  name: string
  providerRecordId: string
  /** An earlier turn ended with the server saying no and nothing settled. This turn is its last. */
  triedBefore: boolean
}

/**
 * `pending` → `sending` for one batch, in one statement, `FOR UPDATE SKIP
 * LOCKED`: two replicas never hold the same row (horizontal-scaling invariant
 * 2). Nothing is claimed for a campaign that is paused or no longer sending.
 * Rows whose first turn was refused keep that turn's `claimed_at` while
 * `pending` and are taken last, so one address a server keeps refusing cannot
 * hold the rest of the list behind it.
 */
export const claimRecipients = async (
  prisma: PrismaClient,
  campaignId: string,
  limit: number,
  authorityEpochId?: string,
): Promise<ClaimedRecipient[]> => {
  if (!authorityEpochId) {
    const campaign = await prisma.newsletterCampaign.findUnique({ where: { id: campaignId },
      select: { currentSendAuthority: { select: { id: true, kind: true } } } })
    if (campaign?.currentSendAuthority?.kind !== 'historical') return []
    authorityEpochId = campaign.currentSendAuthority.id
  }
  const rows = await prisma.$queryRaw<ClaimedRecipient[]>(Prisma.sql`
    WITH sendable AS (
      SELECT c.current_send_authority_id FROM newsletter_campaigns c
      WHERE c.id = ${campaignId}::uuid AND c.status = 'sending'
        AND (c.paused_until IS NULL OR c.paused_until <= now())
        AND c.authorization_pause IS DISTINCT FROM 'required'
        AND c.current_send_authority_id=${authorityEpochId ?? null}::uuid
    ), fresh AS (
      SELECT r.id, false AS tried FROM newsletter_recipients r
      WHERE r.campaign_id = ${campaignId}::uuid AND r.state = 'pending' AND r.message_id IS NULL
        AND r.claimed_at IS NULL
        AND EXISTS (SELECT 1 FROM sendable)
      ORDER BY r.id
      LIMIT ${limit}
      FOR UPDATE OF r SKIP LOCKED
    ), again AS (
      SELECT r.id, true AS tried FROM newsletter_recipients r
      WHERE r.campaign_id = ${campaignId}::uuid AND r.state = 'pending' AND r.message_id IS NULL
        AND r.claimed_at IS NOT NULL
        AND EXISTS (SELECT 1 FROM sendable)
      ORDER BY r.id
      LIMIT GREATEST(${limit} - (SELECT count(*) FROM fresh), 0)
      FOR UPDATE OF r SKIP LOCKED
    ), picked AS (
      SELECT *,gen_random_uuid() AS attempt_id FROM (SELECT id,tried FROM fresh UNION ALL SELECT id,tried FROM again) p
    ), claimed AS (
      UPDATE newsletter_recipients r
      SET state='sending',claimed_at=now(),message_id=NULL,active_send_attempt_id=picked.attempt_id
      FROM picked WHERE r.id=picked.id
      RETURNING r.*,picked.tried,picked.attempt_id
    ), attempts AS (
      INSERT INTO newsletter_send_attempts(id,campaign_id,authority_epoch_id,recipient_id,claimed_at)
      SELECT attempt_id,campaign_id,${authorityEpochId ?? null}::uuid,id,claimed_at FROM claimed RETURNING id
    )
    SELECT c.id,c.email,c.name,c.authority_id AS "authorityId",c.provider_record_id AS "providerRecordId",
      c.claimed_at::text AS "claimedAt",c.tried AS "triedBefore",c.attempt_id AS "attemptId",
      ${authorityEpochId ?? null}::uuid AS "authorityEpochId"
    FROM claimed c JOIN attempts a ON a.id=c.attempt_id
  `)
  // Not yet tried first, each group in the order Postgres orders the ids it claimed by.
  return rows.sort((left, right) =>
    Number(left.triedBefore) - Number(right.triedBefore) || (left.id < right.id ? -1 : 1))
}

/**
 * A claimed row whose address joined the skip list after the send was
 * admitted stops being a recipient, as it would have at the first check: the
 * row goes, and `recipient_count` with it. `audience_progress` is the
 * admission's record of what it skipped and is not written while sending.
 */
export const dropSkippedRecipients = async (
  prisma: PrismaClient,
  input: { campaignId: string; claimedAt: string; ids: string[] },
): Promise<number> => {
  if (input.ids.length === 0) return 0
  const rows = await prisma.$queryRaw<Array<{ dropped: number }>>(Prisma.sql`
    WITH gone AS (
      DELETE FROM newsletter_recipients
      WHERE id = ANY(${input.ids}::uuid[]) AND campaign_id = ${input.campaignId}::uuid
        AND state = 'sending' AND claimed_at = ${input.claimedAt}::timestamp
      RETURNING id,active_send_attempt_id
    ), marked AS (
      UPDATE newsletter_send_attempts a SET outcome='skipped',settled_at=now()
      FROM gone WHERE a.id=gone.active_send_attempt_id RETURNING a.id
    ), counted AS (
      SELECT count(*)::int AS dropped FROM gone
    )
    UPDATE newsletter_campaigns c
    SET recipient_count = GREATEST(c.recipient_count - counted.dropped, 0), updated_at = now()
    FROM counted
    WHERE c.id = ${input.campaignId}::uuid AND counted.dropped > 0
    RETURNING counted.dropped
  `)
  return rows[0]?.dropped ?? 0
}

/**
 * Writes the Message-ID a copy goes out under, before it is handed over, and
 * in doing so asks whether the claim is still this worker's and still inside
 * its window. False means: do not send.
 */
export const stampRecipient = async (
  prisma: Db,
  recipient: Pick<ClaimedRecipient, 'claimedAt' | 'id' | 'attemptId' | 'authorityEpochId'>,
  messageId: string,
): Promise<boolean> => {
  const rows = await prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
    WITH stamped AS (
      UPDATE newsletter_recipients SET message_id=${messageId}
      WHERE id=${recipient.id}::uuid AND state='sending' AND claimed_at=${recipient.claimedAt}::timestamp
        AND active_send_attempt_id=${recipient.attemptId}::uuid
        AND EXISTS (SELECT 1 FROM newsletter_send_attempts a WHERE a.id=${recipient.attemptId}::uuid
          AND a.authority_epoch_id=${recipient.authorityEpochId}::uuid AND a.outcome='claimed')
        AND claimed_at > now()-(${NEWSLETTER_SEND_WINDOW_MS} * interval '1 millisecond')
      RETURNING active_send_attempt_id
    )
    UPDATE newsletter_send_attempts a SET message_id=${messageId},outcome='dispatching'
    FROM stamped WHERE a.id=stamped.active_send_attempt_id AND a.authority_epoch_id=${recipient.authorityEpochId}::uuid
      AND a.outcome='claimed' RETURNING a.id
  `)
  return rows.length === 1
}

/**
 * `bounced` is always a hard bounce: the server said the address takes no
 * mail. A mailbox that would not take this message for now is `failed`, with
 * `bounce` marked soft, because the message never left.
 */
export type RecipientSettlement =
  | { to: 'sent' }
  | { to: 'bounced'; failure: string }
  | { to: 'failed'; failure: string; bounce?: 'soft' }

/**
 * Settles a stamped row from the server's answer. The row is this worker's
 * `sending` claim — or it is `failed` because the claim ran past the horizon
 * while the message was in flight, and what the server then said is the truth
 * that replaces "the outcome is not known". The recipient's row is locked
 * before the campaign's, the order every newsletter write takes them in. An
 * accepted message also ends the campaign's pause: the provider is taking mail
 * again.
 */
export const settleRecipient = async (
  db: Db,
  recipient: Pick<ClaimedRecipient, 'claimedAt' | 'id' | 'attemptId' | 'authorityEpochId'>,
  messageId: string,
  settlement: RecipientSettlement,
): Promise<boolean> => {
  const { to } = settlement
  const answered = to === 'failed' ? 0 : 1
  const outcome = to === 'failed' && settlement.failure === 'NEWSLETTER_OUTCOME_UNKNOWN' ? 'unknown' : to
  const bounce = to === 'bounced' ? 'hard' : to === 'failed' ? settlement.bounce ?? null : null
  const rows = await db.$queryRaw<Array<{ id: string }>>(Prisma.sql`
    WITH prior AS (
      SELECT r.id, r.campaign_id, r.state
      FROM newsletter_recipients r
      WHERE r.id = ${recipient.id}::uuid AND r.message_id = ${messageId}
        AND r.active_send_attempt_id=${recipient.attemptId}::uuid
        AND ((r.state = 'sending' AND r.claimed_at = ${recipient.claimedAt}::timestamp)
          OR (r.state = 'failed' AND ${to} <> 'failed'))
      FOR UPDATE
    ), attempt_result AS (
      UPDATE newsletter_send_attempts a SET outcome=${outcome},
        failure=${to === 'sent' ? null : settlement.failure},settled_at=now()
      WHERE a.id=${recipient.attemptId}::uuid AND a.recipient_id=${recipient.id}::uuid
        AND a.authority_epoch_id=${recipient.authorityEpochId}::uuid AND a.message_id=${messageId}
        AND (a.outcome='dispatching' OR a.outcome='unknown' AND ${to}<>'failed')
      RETURNING a.id
    ), moved AS (
      UPDATE newsletter_recipients r
      SET state = ${to}, claimed_at = NULL,
          sent_at = CASE WHEN ${to} = 'sent' THEN now() ELSE r.sent_at END,
          bounce = ${bounce},
          failure = ${to === 'sent' ? null : settlement.failure}
      FROM prior
      WHERE r.id = prior.id AND EXISTS(SELECT 1 FROM attempt_result)
      RETURNING prior.campaign_id, prior.state AS was
    )
    UPDATE newsletter_campaigns c
    SET sent_count = c.sent_count + ${answered},
        bounced_count = c.bounced_count + ${to === 'bounced' ? 1 : 0},
        failed_count = c.failed_count + ${1 - answered} - CASE WHEN moved.was = 'failed' THEN 1 ELSE 0 END,
        paused_until = CASE WHEN ${to}='sent' AND c.current_send_authority_id=${recipient.authorityEpochId}::uuid
          AND c.authorization_pause IS NULL THEN NULL ELSE c.paused_until END,
        pause_reason = CASE WHEN ${to}='sent' AND c.current_send_authority_id=${recipient.authorityEpochId}::uuid
          AND c.authorization_pause IS NULL THEN NULL ELSE c.pause_reason END,
        updated_at = now()
    FROM moved
    WHERE c.id = moved.campaign_id
    RETURNING c.id
  `)
  return rows.length === 1
}

/**
 * Claimed rows that were not handed to a mail server go back to `pending`.
 * `refused` keeps the claim's instant on the row as the mark of a turn that
 * ended in "no": the row is taken last from now on, and settled on its next.
 */
export const releaseRecipients = async (
  prisma: PrismaClient,
  input: { claimedAt: string; ids: string[]; refused: boolean },
): Promise<void> => {
  if (input.ids.length === 0) return
  await prisma.$executeRaw(Prisma.sql`
    WITH released AS (
      UPDATE newsletter_recipients SET state='pending',message_id=NULL,active_send_attempt_id=NULL,
        claimed_at=CASE WHEN ${input.refused} THEN claimed_at ELSE NULL END
      WHERE id=ANY(${input.ids}::uuid[]) AND state='sending' AND claimed_at=${input.claimedAt}::timestamp
      RETURNING id
    )
    UPDATE newsletter_send_attempts a SET outcome='released',settled_at=now()
    FROM released WHERE a.recipient_id=released.id AND a.claimed_at=${input.claimedAt}::timestamp
      AND a.outcome IN ('claimed','dispatching')
  `)
}

/**
 * Claims past the horizon belong to a worker that is gone. One that carries a
 * Message-ID may have been handed over, so its outcome is not known and it is
 * `failed` for good — an email is never sent a second time on a guess. One
 * without was never offered to any server and returns to `pending`.
 */
export const settleStaleClaims = async (
  prisma: PrismaClient,
  campaignId: string,
  unknownOutcome: string,
): Promise<{ failed: number; released: number }> => {
  const rows = await prisma.$queryRaw<Array<{ failed: number; released: number }>>(Prisma.sql`
    WITH lost AS (
      UPDATE newsletter_recipients
      SET state = 'failed', claimed_at = NULL, failure = ${unknownOutcome}
      WHERE campaign_id = ${campaignId}::uuid AND message_id IS NOT NULL
        AND (state='pending' OR state='sending'
          AND claimed_at < now() - (${NEWSLETTER_STALE_CLAIM_MS} * interval '1 millisecond'))
      RETURNING id,active_send_attempt_id
    ), marked_lost AS (
      UPDATE newsletter_send_attempts a SET outcome='unknown',failure=${unknownOutcome},settled_at=now()
      FROM lost WHERE a.id=lost.active_send_attempt_id RETURNING a.id
    ), unsent AS (
      UPDATE newsletter_recipients
      SET state = 'pending', claimed_at = NULL
      WHERE campaign_id = ${campaignId}::uuid AND state = 'sending' AND message_id IS NULL
        AND claimed_at < now() - (${NEWSLETTER_STALE_CLAIM_MS} * interval '1 millisecond')
      RETURNING id,active_send_attempt_id
    ), marked_unsent AS (
      UPDATE newsletter_send_attempts a SET outcome='released',settled_at=now()
      FROM unsent WHERE a.id=unsent.active_send_attempt_id RETURNING a.id
    ), counted AS (
      SELECT (SELECT count(*) FROM lost)::int AS failed, (SELECT count(*) FROM unsent)::int AS released
    )
    UPDATE newsletter_campaigns c
    SET failed_count = c.failed_count + counted.failed, updated_at = now()
    FROM counted
    WHERE c.id = ${campaignId}::uuid AND counted.failed + counted.released > 0
    RETURNING counted.failed, counted.released
  `)
  return rows[0] ?? { failed: 0, released: 0 }
}
