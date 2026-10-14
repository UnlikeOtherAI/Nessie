import { Prisma } from '@prisma/client'
import { statusNamesDeadAddress } from '@nessie/agent-mail'
import type { ConnectedMailMessage } from '@nessie/schemas'

import { newsletterRecipientIdInText } from './newsletter-message.js'
import { addNewsletterSuppression } from './newsletter-suppression.js'

/**
 * A bounce that arrives after the mail server took the message: a
 * delivery-status notification in the mailbox the campaign was sent from,
 * seen when Clients reads that mailbox (docs/standards/newsletter.md →
 * "Sending"). It is read from the notification's own fields — what the
 * reporting server did, its status, the Message-ID it returns — and from
 * nothing a person would read in it.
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
  const { action, originalMessageId, status } = input.report
  // `delayed` is a server still trying, and `delivered` is not a bounce: only
  // a server that gave up says the message did not arrive.
  if (action !== 'failed' || !originalMessageId || !status) return 'ignored'
  const recipientId = newsletterRecipientIdInText(originalMessageId)
  if (!recipientId || !/^[45]\./.test(status)) return 'ignored'
  // Hard, and so never written to again, only when the status names the
  // address itself — the list the sender holds a server's own reply to. Any
  // other failure is true of this message: a sender whose domain fails
  // authentication is refused for good by every recipient's server at once,
  // and that must not empty the team's list.
  const bounce = statusNamesDeadAddress(status) ? 'hard' : 'soft'

  // One statement moves the row and its campaign's counts together. A row
  // counts as sent from the moment a server answered for it, so a bounce after
  // `sent` adds only a bounce; one after `failed` (the outcome was not known)
  // proves the message had left. A soft bounce may still turn hard; nothing
  // turns a hard one back. The team and the stored Message-ID are the
  // boundary: a notification names a row only in the team that sent it.
  const moved = await tx.$queryRaw<Array<{
    authorityId: string
    campaignId: string
    email: string
    providerRecordId: string
  }>>(Prisma.sql`
    WITH prior AS (
      SELECT r.id, r.state
      FROM newsletter_recipients r
      WHERE r.id = ${recipientId}::uuid
        AND r.organization_id = ${input.organizationId}::uuid
        AND r.team_id = ${input.teamId}::uuid
        AND r.message_id = ${originalMessageId}
        AND (r.state IN ('sent', 'failed') OR (r.state = 'bounced' AND r.bounce = 'soft' AND ${bounce} = 'hard'))
      FOR UPDATE
    ), moved AS (
      UPDATE newsletter_recipients r
      SET state = 'bounced', bounce = ${bounce}, failure = ${serverWords(input.report, status)}, claimed_at = NULL
      FROM prior
      WHERE r.id = prior.id
      RETURNING r.campaign_id, r.email, r.authority_id, r.provider_record_id, prior.state AS was
    ), counted AS (
      UPDATE newsletter_campaigns c
      SET bounced_count = c.bounced_count + CASE WHEN moved.was = 'bounced' THEN 0 ELSE 1 END,
          sent_count = c.sent_count + CASE WHEN moved.was = 'failed' THEN 1 ELSE 0 END,
          failed_count = c.failed_count - CASE WHEN moved.was = 'failed' THEN 1 ELSE 0 END,
          updated_at = now()
      FROM moved
      WHERE c.id = moved.campaign_id
    )
    SELECT campaign_id AS "campaignId", email, authority_id AS "authorityId",
      provider_record_id AS "providerRecordId"
    FROM moved
  `)
  const row = moved[0]
  if (!row) return 'ignored'
  if (bounce === 'hard') {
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
