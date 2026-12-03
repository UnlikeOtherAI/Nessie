import type { PrismaClient } from '@prisma/client'
import {
  recordTriggerHealthFailureInTransaction,
  type ClassifiedTriggerHealthError,
  type TriggerHealthTransition,
} from '@nessie/team-admin'

export { recordTriggerHealthFailureInTransaction, type TriggerHealthTransition }

// A trigger that cannot run has to say so to a person, once.
//
// Before this, a fatal fire flipped `status` to `error` and stopped. The
// scheduler claims only `status = 'active'`, the delivery-retry poller clears
// `next_retry_at` for a non-active trigger, and nothing notified anyone — so the
// schedule was permanently dead and the sole record of why was the newest
// delivery row's `error_message`. A production sweep sat like that for 19 days.
//
// The transition now carries three things: the health STATE (which decides
// whether "Reauthorize" is offered), the REASON and detail (so the surface can
// explain without parsing a message), and a REVISION identifying this specific
// failure, which is what makes the alert exactly-once.
//
// The transition itself — the conditional UPDATE, the ticket-work teardown
// and the alert enqueue — is `recordTriggerHealthFailureInTransaction`
// (`@nessie/team-admin`), which an internal event's recheck and a scope's
// lifecycle write call inside their own transaction
// (docs/standards/internal-events.md). This is the same transition in a
// transaction of its own, for a caller that is already handling a failure.

/**
 * Persist a classified failure and enqueue its alert, in one transaction.
 *
 * The status write is conditional on the trigger not already sitting in this
 * exact state: a schedule that keeps failing the same way must not bump its
 * revision on every sweep, or "once per transition" would become "once per
 * fire". Not every caller holds an exclusive claim on the trigger (the event
 * fan-out has none), so the decision is carried by the WHERE clause and
 * whoever loses the race matches nothing.
 *
 * The transition and its alert commit together, or neither does: once the
 * UPDATE commits the schedule is never swept again, so an alert lost between
 * two statements would be lost for good.
 *
 * Alerting is best-effort and never rethrows. The caller is already in a catch
 * block handling the real failure; losing the notification must not also lose
 * the delivery bookkeeping that records it.
 */
export const recordTriggerHealthFailure = async (
  prisma: PrismaClient,
  input: {
    error: ClassifiedTriggerHealthError
    launchRevision?: string
    triggerId: string
    expectedConfig?: unknown
  },
): Promise<TriggerHealthTransition | null> => {
  try {
    return await prisma.$transaction((tx) => recordTriggerHealthFailureInTransaction(tx, input))
  } catch (persistError) {
    // The trigger may have been deleted between the fire and this write, or the
    // enqueue failed. Either way nothing was committed, so the next fire retries.
    console.error(
      '[worker.trigger-health] failed to record health transition for',
      input.triggerId,
      persistError,
    )
    return null
  }
}
