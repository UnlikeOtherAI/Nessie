import { Prisma } from '@prisma/client'
import { OPERATION_RECEIPT_SCOPE } from '@nessie/db'
import { normalizeOutboundAddress } from '@nessie/agent-mail'
import {
  OUTREACH_LIMITS,
  type NewsletterConsent,
  type OutreachChannel,
  type OutreachPurpose,
  type OutreachSkipReason,
} from '@nessie/schemas'

import { smsStartAddress } from '../comms-sms-start.js'
import { newsletterSkippedEmails } from '../newsletter-suppression.js'
import type { OutreachDb } from './errors.js'

/**
 * Who a batch must not reach, read twice: when its audience is worked out,
 * and again as each recipient is claimed, so a STOP between approval and the
 * send is honoured (docs/standards/outreach.md → "Consent, opt-out, STOP").
 * Every rule here is a structural fact — a stop list row, a consent state, a
 * timestamp — never a reading of what anybody wrote.
 */

/** The address a batch writes to, as the channel takes it: E.164 for texts, lowercased for email. */
export const outreachAddress = (channel: OutreachChannel, raw: string): string | null =>
  channel === 'email' ? normalizeOutboundAddress(raw) : smsStartAddress(raw)

/**
 * Marketing reaches only people whose CRM consent is confirmed: declined
 * never, and not confirmed — including a record the CRM could not say about
 * or a plain address with no record — neither. Service is held back only by
 * the hard stops.
 */
export const outreachConsentSkip = (
  purpose: OutreachPurpose,
  consent: NewsletterConsent | null,
): 'declined' | 'not_confirmed' | null => {
  if (purpose === 'service') return null
  if (consent?.state === 'declined') return 'declined'
  return consent?.state === 'confirmed' ? null : 'not_confirmed'
}

type StopBatch = { id: string; channel: string; endpointId: string; teamId: string; audience: unknown }

const listOf = (audience: unknown): string | null => {
  const value = audience as { kind?: unknown; listId?: unknown } | null
  return value?.kind === 'list' && typeof value.listId === 'string' ? value.listId : null
}

/**
 * The addresses a batch may not reach right now, and why: a STOP on the
 * channel's number (every purpose), the team's email skip list, or an
 * outreach message to the address from another batch in the last day.
 */
export const outreachHardStops = async (
  db: OutreachDb,
  batch: StopBatch,
  addresses: readonly string[],
  now: Date,
): Promise<Map<string, OutreachSkipReason>> => {
  const stops = new Map<string, OutreachSkipReason>()
  const unique = [...new Set(addresses)]
  if (unique.length === 0) return stops
  if (batch.channel === 'email') {
    const skipped = await newsletterSkippedEmails(db, { emails: unique, listId: listOf(batch.audience),
      teamId: batch.teamId })
    for (const email of skipped.keys()) stops.set(email, 'suppressed')
  } else {
    const allocation = await db.smsAllocation.findUnique({ where: { endpointId: batch.endpointId },
      select: { endedAt: true, numberId: true } })
    if (allocation && !allocation.endedAt) {
      const optOuts = await db.operationReceipt.findMany({
        where: {
          scopeKind: OPERATION_RECEIPT_SCOPE.SMS_OPT_OUT,
          scopeId: allocation.numberId,
          status: 'opted_out',
          operationKey: { in: unique },
        },
        select: { operationKey: true },
      })
      for (const row of optOuts) stops.set(row.operationKey, 'opted_out')
    }
  }
  const since = new Date(now.getTime() - OUTREACH_LIMITS.recentGuardMs).toISOString()
  const recent = await db.$queryRaw<Array<{ address: string }>>(Prisma.sql`
    SELECT DISTINCT address FROM outreach_recipients
     WHERE team_id = ${batch.teamId}::uuid AND batch_id <> ${batch.id}::uuid
       AND address = ANY(${unique}::text[])
       AND ((state IN ('sent', 'unknown') AND sent_at > ${since}::timestamp)
         OR (state = 'sending' AND claimed_at > ${since}::timestamp))
  `)
  for (const row of recent) if (!stops.has(row.address)) stops.set(row.address, 'too_recent')
  return stops
}
