import { Prisma } from '@prisma/client'
import { enqueueQueueJob } from '@nessie/db'

import { endTicketWorkForTrigger } from './ticket-trigger-teardown.js'

/**
 * A trigger's move into a non-runnable state, its teardown and its alert
 * enqueue, in the caller's transaction (docs/standards/capability-health-alerts.md,
 * docs/standards/internal-events.md → "Pause").
 *
 * The worker's `recordTriggerHealthFailure` wraps this in a transaction of its
 * own; an internal event's recheck and a scope's lifecycle write
 * (`pauseInternalEventTriggersForScope`) call it inside the transaction that
 * decided the trigger must stop, so the transition commits with that fact or
 * not at all. It never catches: inside a caller's transaction a failure rolls
 * the whole write back, and the caller's own retry decides again.
 */

export type ClassifiedTriggerHealthError = {
  isReauthorizable: boolean
  message: string
  reason: string
}

/** Non-runnable states a health failure moves a trigger into. */
export type TriggerHealthStatus = 'error' | 'needs_reauthorization'

export type TriggerHealthTransition = {
  healthRevision: number
  reason: string
  status: TriggerHealthStatus
  triggerId: string
}

export const recordTriggerHealthFailureInTransaction = async (
  tx: Prisma.TransactionClient,
  input: {
    error: ClassifiedTriggerHealthError
    triggerId: string
    onlyActive?: boolean
    expectedConfig?: unknown
    launchRevision?: string
  },
): Promise<TriggerHealthTransition | null> => {
  const status: TriggerHealthStatus = input.error.isReauthorizable ? 'needs_reauthorization' : 'error'
  // One conditional statement, not a read followed by a write: the revision
  // advances only when this failure differs from the one already recorded,
  // so a trigger that keeps failing the same way alerts once, and two
  // concurrent failures of one trigger produce one transition.
  // `IS DISTINCT FROM` because `health_reason` is nullable.
  const rows = await tx.$queryRaw<Array<{ healthRevision: number; visibilityRevision: string | null }>>(
    Prisma.sql`
      UPDATE "agent_triggers"
      SET
        "enabled" = false,
        "health_detail" = ${input.error.message},
        "health_reason" = ${input.error.reason},
        "health_revision" = "health_revision" + 1,
        "status" = ${status}::"AgentTriggerStatus"
      WHERE "id" = ${input.triggerId}::uuid
        ${input.expectedConfig === undefined ? Prisma.empty
          : Prisma.sql`AND "config" = ${JSON.stringify(input.expectedConfig)}::jsonb`}
        ${input.launchRevision === undefined ? Prisma.empty
          : Prisma.sql`AND "launch_revision" = ${input.launchRevision}`}
        AND (${input.onlyActive !== true} OR ("enabled" = true AND "status" = 'active'::"AgentTriggerStatus"))
        AND (
          "status" <> ${status}::"AgentTriggerStatus"
          OR "health_reason" IS DISTINCT FROM ${input.error.reason}
        )
      RETURNING "health_revision" AS "healthRevision", "config"->>'visibilityRevision' AS "visibilityRevision"
    `,
  )
  const transition = rows[0]
  if (!transition) return null
  const { healthRevision, visibilityRevision } = transition
  // Only the transition that stopped the trigger can end its ticket work.
  await endTicketWorkForTrigger(tx, { triggerId: input.triggerId })

  await enqueueQueueJob(tx, {
    // One job per transition; the consumer's `UserAlert` rows are unique on
    // (user_id, event_key) with the same revision, so a redelivery cannot
    // notify twice.
    idempotencyKey: `trigger-health:${input.triggerId}:${healthRevision}`,
    payload: {
      healthRevision,
      ...(visibilityRevision == null ? {} : { visibilityRevision }),
      reason: input.error.reason,
      status,
      triggerId: input.triggerId,
    } satisfies Prisma.InputJsonObject,
    topic: 'trigger.health-alert',
  })
  return { healthRevision, reason: input.error.reason, status, triggerId: input.triggerId }
}
