import { Prisma, type PrismaClient } from '@prisma/client'
import { isJsonRecord, type EncryptionKeyRingInput } from '@nessie/runtime'
import { readArrivalWatch, type ArrivalWatch } from '@nessie/schemas'
import { watchSendersMatchAddress, watchSendersMatchKeys } from './arrival-watch-keys.js'
import { emailReceiptPayloads } from './email-trigger-arrival-matching.js'

/**
 * The dispatch half of arrival watches (docs/standards/arrival-watches.md).
 * Everything here is structural: the trigger's filter already matched the
 * account, conversation and thread; this adds the senders, the end date and,
 * for a one-shot watch, whether an earlier wake is still running or has acted.
 * No model is asked whether an arrival is the awaited one — the assistant
 * reads it when it wakes, and says nothing when it is not.
 */

const LIVE_RUN_STATUSES = Prisma.sql`('pending', 'running', 'waiting_approval', 'waiting_input')`
const UNFINISHED_OR_COMPLETED = Prisma.sql`('pending', 'running', 'waiting_approval', 'waiting_input', 'completed')`
/**
 * The run told the person something in its conversation: its own answer
 * (`run-reply:<run>`, `completion.ts`) or a card it posted, which is the whole
 * turn when an agent answers with one.
 */
const replyOf = (run: Prisma.Sql) => Prisma.sql`(EXISTS (SELECT 1 FROM messages m
  WHERE m.thread_id = ${run}.thread_id AND m.client_message_id = 'run-reply:' || ${run}.id::text)
  OR EXISTS (SELECT 1 FROM agent_cards c WHERE c.thread_id = ${run}.thread_id AND c.run_id = ${run}.id))`

/**
 * A wake is a delivery and the run it started, or the run it was drained into
 * when the conversation was busy; a budget continuation keeps the trigger.
 * Behind a busy turn the delivery is already `delivered` and its kickoff waits
 * as a `run_thread_pending_messages` row, with no run yet: that wake is still
 * to come. Each part is a correlated probe on `trigger` (a SQL expression for
 * its id).
 */
export const arrivalWakeSql = (trigger: Prisma.Sql) => ({
  /** A wake that is queued, waiting behind another turn, or still running. */
  inFlight: Prisma.sql`(
    EXISTS (SELECT 1 FROM agent_trigger_deliveries d WHERE d.trigger_id = ${trigger} AND d.status = 'pending')
    OR EXISTS (SELECT 1 FROM agent_trigger_deliveries d
      JOIN run_thread_pending_messages p ON p.trigger_delivery_id = d.id
      WHERE d.trigger_id = ${trigger})
    OR EXISTS (SELECT 1 FROM runs r WHERE r.trigger_id = ${trigger} AND r.status IN ${LIVE_RUN_STATUSES})
    OR EXISTS (SELECT 1 FROM agent_trigger_deliveries d
      JOIN runs r ON r.drained_trigger_delivery_ids @> ARRAY[d.id]
      WHERE d.trigger_id = ${trigger} AND d.status = 'delivered' AND r.status IN ${LIVE_RUN_STATUSES}))`,
  /**
   * A wake that acted: its run answered the person, or it ended in a way
   * other than completing (failed, cancelled, or no run found). A wake whose
   * run completed without a word decided the arrival was not the awaited one.
   */
  acted: Prisma.sql`(
    EXISTS (SELECT 1 FROM runs r WHERE r.trigger_id = ${trigger} AND ${replyOf(Prisma.sql`r`)})
    OR EXISTS (SELECT 1 FROM agent_trigger_deliveries d
      JOIN runs r ON r.drained_trigger_delivery_ids @> ARRAY[d.id]
      WHERE d.trigger_id = ${trigger} AND d.status = 'delivered' AND ${replyOf(Prisma.sql`r`)})
    OR EXISTS (SELECT 1 FROM agent_trigger_deliveries d
      WHERE d.trigger_id = ${trigger} AND d.status = 'delivered'
        AND NOT EXISTS (SELECT 1 FROM run_thread_pending_messages p WHERE p.trigger_delivery_id = d.id)
        AND NOT EXISTS (SELECT 1 FROM runs r
          WHERE r.trigger_delivery_id = d.id AND r.status IN ${UNFINISHED_OR_COMPLETED})
        AND NOT EXISTS (SELECT 1 FROM runs r
          WHERE r.drained_trigger_delivery_ids @> ARRAY[d.id] AND r.status IN ${UNFINISHED_OR_COMPLETED})))`,
})

export type ArrivalWatchWakes = { inFlight: boolean; acted: boolean }

type Reader = Pick<PrismaClient, '$queryRaw'>

export const readArrivalWatchWakes = async (db: Reader, triggerId: string): Promise<ArrivalWatchWakes> => {
  const wake = arrivalWakeSql(Prisma.sql`${triggerId}::uuid`)
  const [row] = await db.$queryRaw<ArrivalWatchWakes[]>(Prisma.sql`
    SELECT ${wake.inFlight} AS "inFlight", ${wake.acted} AS "acted"`)
  return { inFlight: row?.inFlight === true, acted: row?.acted === true }
}

/** A one-shot watch wakes again only after every earlier wake ended quietly. */
const oneShotSpent = async (db: Reader, triggerId: string): Promise<boolean> => {
  const wakes = await readArrivalWatchWakes(db, triggerId)
  return wakes.inFlight || wakes.acted
}

export type OpenArrivalWatch = { watch: ArrivalWatch }

/**
 * `null` for a trigger that is not a watch; `'closed'` for one that must not
 * wake (unreadable, ended, past its date, or a one-shot whose earlier wake is
 * running or acted); the watch otherwise.
 */
export const openArrivalWatch = async (
  db: Reader, trigger: { id: string; config: unknown }, now: Date = new Date(),
): Promise<OpenArrivalWatch | 'closed' | null> => {
  if (!isJsonRecord(trigger.config) || trigger.config['watch'] === undefined) return null
  const watch = readArrivalWatch(trigger.config)
  if (!watch || watch.endedAt || new Date(watch.until).getTime() <= now.getTime()) return 'closed'
  if (!watch.repeat && await oneShotSpent(db, trigger.id)) return 'closed'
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
 * creates its delivery and run, before the delivery exists. Two arrivals
 * racing for one watch take the trigger row in turn; the second sees the
 * first's delivery and wakes nothing. The trigger itself is not written:
 * changing it would invalidate the run.
 */
export const claimArrivalWatch = async (tx: Prisma.TransactionClient, triggerId: string): Promise<boolean> => {
  await tx.$queryRaw(Prisma.sql`SELECT id FROM agent_triggers WHERE id = ${triggerId}::uuid FOR NO KEY UPDATE`)
  return !(await oneShotSpent(tx, triggerId))
}

/**
 * `queueTriggerRun`'s `canCommit` for a trigger that is a one-shot watch; a
 * repeating watch and every other trigger claim nothing. A retried delivery
 * claims like a first one: it is still `failed` here, which counts neither as
 * in flight nor as acted, so it never stands in its own way. Refused, it keeps
 * its retry lease and the poller asks again: a wake that ended quietly lets it
 * through, and one that acted has the sweep end the watch, whose retries stop
 * with it.
 */
export const arrivalWatchClaim = (
  trigger: { id: string; config: unknown },
): ((tx: Prisma.TransactionClient) => Promise<boolean>) | undefined => {
  const watch = readArrivalWatch(trigger.config)
  return watch && !watch.repeat ? (tx) => claimArrivalWatch(tx, trigger.id) : undefined
}
