import { Prisma, type PrismaClient } from '@prisma/client'
import { isJsonRecord, type EncryptionKeyRingInput } from '@nessie/runtime'
import { readArrivalWatch, type ArrivalWatch } from '@nessie/schemas'
import { watchSendersMatchAddress, watchSendersMatchKeys } from './arrival-watch-keys.js'
import { emailReceiptPayloads } from './email-trigger-arrival-matching.js'

/**
 * The dispatch half of arrival watches (docs/standards/arrival-watches.md).
 * Everything here is structural: the trigger's filter already matched the
 * account, conversation and thread; this adds the senders, the end date and
 * "only the first one". No model is asked whether an arrival is the awaited
 * one — the assistant reads it when it wakes.
 */

/** Delivered or waiting for its run: the arrival a one-shot watch was for. */
const SPENT_DELIVERY_STATUSES = ['pending', 'delivered'] as const

type Reader = Pick<PrismaClient, 'agentTriggerDelivery'>

const hasSpentDelivery = async (db: Reader, triggerId: string): Promise<boolean> =>
  await db.agentTriggerDelivery.count({ where: { triggerId, status: { in: [...SPENT_DELIVERY_STATUSES] } } }) > 0

export type OpenArrivalWatch = { watch: ArrivalWatch }

/**
 * `null` for a trigger that is not a watch; `'closed'` for one that must not
 * wake (unreadable, ended, past its date, or a one-shot that already woke);
 * the watch otherwise.
 */
export const openArrivalWatch = async (
  db: Reader, trigger: { id: string; config: unknown }, now: Date = new Date(),
): Promise<OpenArrivalWatch | 'closed' | null> => {
  if (!isJsonRecord(trigger.config) || trigger.config['watch'] === undefined) return null
  const watch = readArrivalWatch(trigger.config)
  if (!watch || watch.endedAt || new Date(watch.until).getTime() <= now.getTime()) return 'closed'
  if (!watch.repeat && await hasSpentDelivery(db, trigger.id)) return 'closed'
  return { watch }
}

type SenderFact = { uid?: number; from: string | null; normal: boolean }

/**
 * The receipts a watch's senders admit. A native mail payload carries sender
 * keys; an IMAP receipt may span several messages, whose From addresses the
 * caller read live from the provider (`facts`); Slack names its member.
 */
export const arrivalWatchReceipts = (
  watch: ArrivalWatch, payload: Record<string, unknown>, facts: readonly SenderFact[] | null,
  keyRing?: () => EncryptionKeyRingInput,
): Record<string, unknown>[] => {
  const from = watch.from
  if (!from?.length) return [payload]
  if (watch.source === 'slack') {
    return typeof payload['senderExternalId'] === 'string' && from.includes(payload['senderExternalId'])
      ? [payload] : []
  }
  if (payload['source'] === 'mailbox') {
    return facts ? emailReceiptPayloads(payload, [...facts], fact => watchSendersMatchAddress(from, fact.from)) : []
  }
  return watchSendersMatchKeys(from, payload, keyRing) ? [payload] : []
}

/** Whether a watch's senders can only be told from the provider's headers. */
export const arrivalWatchNeedsSenderFacts = (watch: ArrivalWatch, payload: Record<string, unknown>): boolean =>
  watch.source === 'email' && Boolean(watch.from?.length) && payload['source'] === 'mailbox'

/**
 * The fire's commit claim for a one-shot watch, inside the transaction that
 * creates its delivery and run. Two arrivals racing for one watch take the
 * trigger row in turn; the second sees the first's delivery and wakes nothing.
 * The trigger itself is not written: changing it would invalidate the run.
 */
export const claimArrivalWatch = async (tx: Prisma.TransactionClient, triggerId: string): Promise<boolean> => {
  await tx.$queryRaw(Prisma.sql`SELECT id FROM agent_triggers WHERE id = ${triggerId}::uuid FOR NO KEY UPDATE`)
  return !(await hasSpentDelivery(tx, triggerId))
}
