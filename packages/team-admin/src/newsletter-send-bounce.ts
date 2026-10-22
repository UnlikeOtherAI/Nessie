import { Prisma } from '@prisma/client'
import { normalizeOutboundAddress, statusNamesDeadAddress } from '@nessie/agent-mail'
import type { ConnectedMailMessage } from '@nessie/schemas'

import { newsletterRecipientIdInText } from './newsletter-message.js'
import { addNewsletterSuppression } from './newsletter-suppression.js'

/**
 * A bounce that arrives after the mail server took the message: a
 * delivery-status notification in the mailbox the campaign was sent from,
 * seen when Clients reads that mailbox (docs/standards/newsletter.md →
 * "Sending"). It is read from the notification's own fields — what the
 * reporting server did, its status, the address it was trying, the Message-ID
 * it returns — and from nothing a person would read in it.
 *
 * Called by the mailbox sync itself, in the transaction that stores the
 * notification, so a sync started by a person and one started by the worker
 * both record it and a notification already stored is never counted twice.
 */

type DeliveryReport = NonNullable<ConnectedMailMessage['deliveryReport']>

/** Bounded, and never a control character: this is a stranger's server writing into a team's report. */
const serverWords = (report: DeliveryReport, status: string): string =>
  [...(report.diagnostic ?? status)].filter((char) => char >= ' ').join('').slice(0, 500)

export const recordNewsletterDeliveryReport = async (
  tx: Prisma.TransactionClient,
  input: { organizationId: string; report: DeliveryReport; teamId: string },
): Promise<'ignored' | 'recorded'> => {
  const { action, finalRecipient, originalMessageId, status } = input.report
  // `delayed` is a server still trying, and `delivered` is not a bounce: only
  // a server that gave up says the message did not arrive.
  if (action !== 'failed' || !originalMessageId || !status || !/^[45]\./.test(status)) return 'ignored'
  const recipientId = newsletterRecipientIdInText(originalMessageId)
  if (!recipientId) return 'ignored'

  // Hard — `bounced`, and never written to again — only when the status names
  // the address itself and the address is this recipient's own: mail they
  // forwarded on reports on where it went, and a dead forwarding target is
  // not a dead subscriber. Any other failure is true of this message only: a
  // full mailbox, or a sender whose domain fails authentication, which every
  // recipient's server says at once and must not empty the team's list. That
  // is a soft bounce: the row stays `sent`, marked.
  //
  // One statement settles the row, then its campaign's counts: the recipient's
  // row is locked before the campaign's, the order every newsletter write
  // takes them in. A row recorded `failed` (its outcome was not known) or
  // still `sending` was handed over after all, so it now counts as sent. A
  // soft bounce may still turn hard; nothing undoes a hard one. The team and
  // the stored Message-ID are the boundary: a notification names a row only
  // in the team that sent it.
  const moved = await tx.$queryRaw<Array<{
    authorityId: string
    bounce: 'hard' | 'soft'
    campaignId: string
    email: string
    providerRecordId: string
  }>>(Prisma.sql`
    WITH prior AS (
      SELECT r.id, r.state, r.bounce,
        CASE WHEN ${statusNamesDeadAddress(status)} AND r.email = ${normalizeOutboundAddress(finalRecipient)}
          THEN 'hard' ELSE 'soft' END AS kind
      FROM newsletter_recipients r
      WHERE (r.id = ${recipientId}::uuid OR EXISTS (
        SELECT 1 FROM newsletter_send_attempts a WHERE a.id=${recipientId}::uuid
          AND a.id=r.active_send_attempt_id AND a.recipient_id=r.id AND a.message_id=${originalMessageId}))
        AND r.organization_id = ${input.organizationId}::uuid
        AND r.team_id = ${input.teamId}::uuid
        AND r.message_id = ${originalMessageId}
        AND r.state IN ('sending', 'sent', 'failed')
      FOR UPDATE
    ), moved AS (
      UPDATE newsletter_recipients r
      SET state = CASE WHEN prior.kind = 'hard' THEN 'bounced' ELSE 'sent' END,
          bounce = prior.kind,
          failure = ${serverWords(input.report, status)},
          sent_at = COALESCE(r.sent_at, now()),
          claimed_at = NULL
      FROM prior
      WHERE r.id = prior.id AND NOT (prior.kind = 'soft' AND prior.bounce IS NOT NULL)
      RETURNING r.campaign_id, r.email, r.authority_id, r.provider_record_id,
        r.active_send_attempt_id, prior.state AS was, prior.kind AS kind
    ), attempt_result AS (
      UPDATE newsletter_send_attempts a SET outcome=CASE WHEN moved.kind='hard' THEN 'bounced' ELSE 'sent' END,
        failure=${serverWords(input.report, status)},settled_at=now()
      FROM moved WHERE a.id=moved.active_send_attempt_id AND a.message_id=${originalMessageId}
    ), counted AS (
      UPDATE newsletter_campaigns c
      SET sent_count = c.sent_count + CASE WHEN moved.was IN ('sending', 'failed') THEN 1 ELSE 0 END,
          failed_count = c.failed_count - CASE WHEN moved.was = 'failed' THEN 1 ELSE 0 END,
          bounced_count = c.bounced_count + CASE WHEN moved.kind = 'hard' THEN 1 ELSE 0 END,
          updated_at = now()
      FROM moved
      WHERE c.id = moved.campaign_id
    )
    SELECT campaign_id AS "campaignId", email, authority_id AS "authorityId",
      provider_record_id AS "providerRecordId", kind AS bounce
    FROM moved
  `)
  const row = moved[0]
  if (!row) return 'ignored'
  if (row.bounce === 'hard') {
    await addNewsletterSuppression(tx, {
      authorityId: row.authorityId,
      campaignId: row.campaignId,
      email: row.email,
      kind: 'bounced',
      listId: null,
      organizationId: input.organizationId,
      providerRecordId: row.providerRecordId,
      teamId: input.teamId,
    })
  }
  return 'recorded'
}
