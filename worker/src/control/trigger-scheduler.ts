import { captureWorkerFault } from '../instrument.js'
import { randomUUID } from 'node:crypto'
import { Prisma, type PrismaClient } from '@prisma/client'
import { buildNextScheduledRunAt, isOneOffConfig } from '@nessie/runtime'
import type { AgentTriggerType } from '@nessie/schemas'
import {
  emptySkipReferenceTime,
  hasPendingThreadWork,
  recordEmptyFireSkip,
  triggerOptsIntoEmptySkip,
} from './trigger-empty-skip.js'
import {
  preflightScheduledTriggerRun,
  queueTriggerRun,
  recordScheduledTriggerAdmissionFailure,
} from './trigger-run.js'
import { queueWorkflowTriggerRun } from './workflow-trigger-run.js'

const DEFAULT_SCHEDULER_LEASE_MS = 60_000

type ClaimedScheduledTrigger = {
  agentId: string | null
  config: unknown
  id: string
  nextRunAt: Date
  schedulerClaimId: string
  targetChannelId: string | null
  targetThreadId: string | null
  type: AgentTriggerType
  workflowInstallationId: string | null
}

const claimDueScheduledTriggers = async (
  prisma: PrismaClient,
  input: {
    leaseMs?: number
    limit: number
    now?: Date
  },
): Promise<ClaimedScheduledTrigger[]> => {
  const now = input.now ?? new Date()
  const claimId = randomUUID()
  const leaseExpiry = new Date(now.getTime() - (input.leaseMs ?? DEFAULT_SCHEDULER_LEASE_MS))

  return prisma.$queryRaw<ClaimedScheduledTrigger[]>(
    Prisma.sql`
      WITH due AS (
        SELECT at.id
        FROM "agent_triggers" AS at
        WHERE at."enabled" = true
          AND at."status" = 'active'::"AgentTriggerStatus"
          AND at."type" IN ('scheduled'::"AgentTriggerType", 'interval'::"AgentTriggerType")
          AND at."next_run_at" IS NOT NULL
          AND at."next_run_at" <= ${now}
          AND (
            at."scheduler_claimed_at" IS NULL
            OR at."scheduler_claimed_at" < ${leaseExpiry}
          )
        ORDER BY at."next_run_at" ASC, at."created_at" ASC
        FOR UPDATE SKIP LOCKED
        LIMIT ${input.limit}
      )
      UPDATE "agent_triggers" AS at
      SET
        "scheduler_claim_id" = ${claimId}::uuid,
        "scheduler_claimed_at" = ${now}
      FROM due
      WHERE at."id" = due."id"
      RETURNING
        at."agent_id" AS "agentId",
        at."config",
        at."id",
        at."next_run_at" AS "nextRunAt",
        at."scheduler_claim_id" AS "schedulerClaimId",
        at."target_channel_id" AS "targetChannelId",
        at."target_thread_id" AS "targetThreadId",
        at."type",
        at."workflow_installation_id" AS "workflowInstallationId"
    `,
  )
}

/**
 * Next fire time plus the status the row should carry afterwards.
 *
 * `buildNextScheduledRunAt` returns null for two different reasons, and they
 * must not look the same on the row: a one-off has simply done its job, while
 * a recurring schedule that returned null has reached its `until` and lapsed.
 * Leaving the latter `active` with no next run would be a silent zombie —
 * indistinguishable from a broken config. Pausing it is reversible: extend the
 * end date and resume.
 */
const settleRecurringClaim = (input: {
  config: unknown
  from: Date
  now: Date
  type: Parameters<typeof buildNextScheduledRunAt>[0]['type']
}): { nextRunAt: Date | null; status: 'active' | 'paused' } => {
  const nextRunAt = buildNextScheduledRunAt(input)
  return {
    nextRunAt,
    status:
      nextRunAt === null && !isOneOffConfig(input.config) ? 'paused' : 'active',
  }
}

const finalizeScheduledTriggerClaim = async (
  prisma: PrismaClient,
  input: {
    claimId: string
    nextRunAt: Date | null
    preserveNonActiveStatus?: boolean
    status?: 'active' | 'error' | 'paused'
    triggerId: string
  },
): Promise<void> => {
  const preserveNonActiveStatus = input.preserveNonActiveStatus ?? false
  await prisma.$executeRaw(
    Prisma.sql`
      UPDATE "agent_triggers"
      SET
        "next_run_at" = ${input.nextRunAt},
        "scheduler_claim_id" = NULL,
        "scheduler_claimed_at" = NULL,
        "status" = CASE
          WHEN ${input.status}::"AgentTriggerStatus" IS NULL THEN "status"
          WHEN ${preserveNonActiveStatus} AND "status" <> 'active'::"AgentTriggerStatus"
            THEN "status"
          ELSE ${input.status}::"AgentTriggerStatus"
        END
      WHERE "id" = ${input.triggerId}::uuid
        AND "scheduler_claim_id" = ${input.claimId}::uuid
    `,
  )
}

/**
 * Keep a scheduler-owned transient failure on the same occurrence.
 *
 * `next_run_at` is both the cadence anchor and part of the delivery key. Moving
 * it to a retry instant creates a second occurrence, so a successful delivery
 * retry can be followed by a duplicate scheduler fire. Retaining the claim
 * until its normal lease expires backs off the scheduler without changing that
 * identity. The next claimant still fences this one by replacing claim id.
 */
const deferScheduledTriggerClaim = async (
  prisma: PrismaClient,
  input: { claimId: string; now: Date; triggerId: string },
): Promise<void> => {
  await prisma.$executeRaw(
    Prisma.sql`
      UPDATE "agent_triggers"
      SET "scheduler_claimed_at" = ${input.now}
      WHERE "id" = ${input.triggerId}::uuid
        AND "scheduler_claim_id" = ${input.claimId}::uuid
    `,
  )
}

/**
 * Any persisted delivery is the durable authority for its occurrence. It owns
 * the same dedupe key the scheduler uses, so the scheduler must settle cadence
 * even if a retry completed between dispatch throwing and this lookup.
 */
const deliveryOwnsScheduledOccurrence = async (
  prisma: PrismaClient,
  input: { dedupeKey: string; triggerId: string },
): Promise<boolean> => {
  const delivery = await prisma.agentTriggerDelivery.findFirst({
    where: {
      dedupeKey: input.dedupeKey,
      triggerId: input.triggerId,
    },
    select: { id: true },
  })
  return delivery !== null
}

const settleDeliveryOwnedScheduledClaim = async (
  prisma: PrismaClient,
  input: {
    claimId: string
    config: unknown
    from: Date
    now: Date
    triggerId: string
    type: Parameters<typeof buildNextScheduledRunAt>[0]['type']
  },
): Promise<void> => {
  const settled = settleRecurringClaim(input)
  await finalizeScheduledTriggerClaim(prisma, {
    claimId: input.claimId,
    nextRunAt: settled.nextRunAt,
    // A terminal recurring schedule must stop producing future occurrences,
    // but an earlier dispatch may already have put the trigger in `error`.
    // Never revive that classified state just to settle its cadence.
    ...(settled.status === 'paused'
      ? { preserveNonActiveStatus: true, status: 'paused' as const }
      : {}),
    triggerId: input.triggerId,
  })
}

export const sweepDueScheduledTriggers = async (
  prisma: PrismaClient,
  input: {
    limit: number
    now?: Date
  },
): Promise<void> => {
  const now = input.now ?? new Date()
  const claimedTriggers = await claimDueScheduledTriggers(prisma, input)

  if (claimedTriggers.length === 0) return

  // Batch-load the related agent/workflowInstallation rows for every claimed
  // trigger in one query instead of re-fetching per trigger inside the loop.
  const relations = await prisma.agentTrigger.findMany({
    where: { id: { in: claimedTriggers.map((trigger) => trigger.id) } },
    select: {
      agent: {
        select: {
          agentKind: true,
          organizationId: true,
          projectId: true,
          teamId: true,
        },
      },
      createdAt: true,
      id: true,
      lastFiredAt: true,
      workflowInstallation: {
        select: {
          active: true,
          channelId: true,
          id: true,
          organizationId: true,
          projectId: true,
          status: true,
          teamId: true,
        },
      },
    },
  })
  const relationsById = new Map(relations.map((relation) => [relation.id, relation]))

  for (const trigger of claimedTriggers) {
    const relation = relationsById.get(trigger.id)

    if (trigger.workflowInstallationId) {
      const workflowInstallation = relation?.workflowInstallation

      if (!workflowInstallation) {
        await finalizeScheduledTriggerClaim(prisma, {
          claimId: trigger.schedulerClaimId,
          nextRunAt: trigger.nextRunAt,
          status: 'error',
          triggerId: trigger.id,
        })
        continue
      }

      try {
        await queueWorkflowTriggerRun(prisma, {
          dedupeKey: `scheduled:${trigger.id}:${trigger.nextRunAt.toISOString()}`,
          payload: {
            scheduledFor: trigger.nextRunAt.toISOString(),
            triggerId: trigger.id,
          },
          source: 'scheduler',
          trigger: {
            id: trigger.id,
            type: trigger.type,
            workflowInstallation,
          },
        })

        await finalizeScheduledTriggerClaim(prisma, {
          claimId: trigger.schedulerClaimId,
          ...settleRecurringClaim({
            config: trigger.config,
            from: trigger.nextRunAt,
            now,
            type: trigger.type,
          }),
          triggerId: trigger.id,
        })
      } catch (error) {
        captureWorkerFault(error, 'trigger_scheduler', 'workflow_trigger_dispatch_failed')
        console.error(
          '[worker.trigger-sweep] workflow dispatch failed',
          JSON.stringify({
            nextRunAt: trigger.nextRunAt.toISOString(),
            triggerId: trigger.id,
          }),
          error,
        )
        const dedupeKey = `scheduled:${trigger.id}:${trigger.nextRunAt.toISOString()}`
        if (await deliveryOwnsScheduledOccurrence(prisma, { dedupeKey, triggerId: trigger.id })) {
          await settleDeliveryOwnedScheduledClaim(prisma, {
            claimId: trigger.schedulerClaimId,
            config: trigger.config,
            from: trigger.nextRunAt,
            now,
            triggerId: trigger.id,
            type: trigger.type,
          })
        } else {
          await deferScheduledTriggerClaim(prisma, {
            claimId: trigger.schedulerClaimId,
            now,
            triggerId: trigger.id,
          })
        }
      }
      continue
    }

    const dedupeKey = `scheduled:${trigger.id}:${trigger.nextRunAt.toISOString()}`
    const payload = {
      scheduledFor: trigger.nextRunAt.toISOString(),
      triggerId: trigger.id,
    }

    try {
      if (!trigger.targetChannelId || !trigger.targetThreadId || !trigger.agentId) {
        await recordScheduledTriggerAdmissionFailure(prisma, {
          dedupeKey,
          detail: 'its saved agent or target channel is missing',
          payload,
          source: 'scheduler',
          triggerId: trigger.id,
        })
        await settleDeliveryOwnedScheduledClaim(prisma, {
          claimId: trigger.schedulerClaimId,
          config: trigger.config,
          from: trigger.nextRunAt,
          now,
          triggerId: trigger.id,
          type: trigger.type,
        })
        continue
      }

      if (!relation?.agent) {
        await recordScheduledTriggerAdmissionFailure(prisma, {
          dedupeKey,
          detail: 'its saved agent no longer exists',
          payload,
          source: 'scheduler',
          triggerId: trigger.id,
        })
        await settleDeliveryOwnedScheduledClaim(prisma, {
          claimId: trigger.schedulerClaimId,
          config: trigger.config,
          from: trigger.nextRunAt,
          now,
          triggerId: trigger.id,
          type: trigger.type,
        })
        continue
      }

      const targetChannelId = trigger.targetChannelId
      const targetThreadId = trigger.targetThreadId
      const agentId = trigger.agentId
      const agent = relation.agent

      // Authority comes before the optional empty-work optimisation. Otherwise
      // a quiet schedule whose agent or saved human was removed would keep
      // recording harmless-looking skips forever and never become unhealthy.
      // The delivery lookup inside this preflight runs first, so reclaiming an
      // already-owned occurrence cannot rewrite its terminal outcome.
      const preflight = await preflightScheduledTriggerRun(prisma, {
        dedupeKey,
        payload,
        source: 'scheduler',
        trigger: {
          agent,
          agentId,
          config: trigger.config,
          id: trigger.id,
          targetChannelId,
          targetThreadId,
          type: trigger.type,
        },
      })
      if (preflight === 'handled') {
        await settleDeliveryOwnedScheduledClaim(prisma, {
          claimId: trigger.schedulerClaimId,
          config: trigger.config,
          from: trigger.nextRunAt,
          now,
          triggerId: trigger.id,
          type: trigger.type,
        })
        continue
      }

      // Empty-fire skip: an opted-in schedule whose target thread has seen no
      // new work since the last run records a `skipped` delivery and advances
      // the schedule without enqueueing a run, so it never burns tokens on a
      // no-op. Triggers that do not opt in, or whose thread has any pending
      // work, always run — emptiness is never assumed.
      //
      // Inside the per-trigger try, because a throw here used to escape the
      // loop entirely: the remaining claimed triggers were never dispatched and
      // their claims were left to expire, so one bad row stalled the whole
      // batch for a lease period.
      if (
        triggerOptsIntoEmptySkip(trigger.config)
        && !(await hasPendingThreadWork(prisma, {
          agentId,
          since: emptySkipReferenceTime({
            createdAt: relation.createdAt,
            lastFiredAt: relation.lastFiredAt,
          }),
          threadId: targetThreadId,
        }))
      ) {
        await recordEmptyFireSkip(prisma, {
          dedupeKey,
          payload: {
            reason: 'empty_work_source',
            scheduledFor: trigger.nextRunAt.toISOString(),
          },
          source: 'scheduler',
          triggerId: trigger.id,
        })
        await finalizeScheduledTriggerClaim(prisma, {
          claimId: trigger.schedulerClaimId,
          ...settleRecurringClaim({
            config: trigger.config,
            from: trigger.nextRunAt,
            now,
            type: trigger.type,
          }),
          triggerId: trigger.id,
        })
        continue
      }

      await queueTriggerRun(prisma, {
        admissionPolicy: 'scheduled_fail_closed',
        dedupeKey,
        payload,
        source: 'scheduler',
        trigger: {
          agent,
          agentId,
          config: trigger.config,
          id: trigger.id,
          targetChannelId,
          targetThreadId,
          type: trigger.type,
        },
      })

      await finalizeScheduledTriggerClaim(prisma, {
        claimId: trigger.schedulerClaimId,
        ...settleRecurringClaim({
          config: trigger.config,
          from: trigger.nextRunAt,
          now,
          type: trigger.type,
        }),
        triggerId: trigger.id,
      })
    } catch (error) {
      captureWorkerFault(error, 'trigger_scheduler', 'trigger_dispatch_failed')
      // Never silently. A bare `catch {}` here meant a trigger that threw
      // before its delivery row existed retried every 60s forever with no log,
      // no delivery, and no counter — invisible by construction. A classified
      // failure (identity, target) has already recorded its own health and is
      // no longer claimable; anything else is genuinely transient and retries.
      console.error(
        '[worker.trigger-sweep] dispatch failed',
        JSON.stringify({
          nextRunAt: trigger.nextRunAt.toISOString(),
          triggerId: trigger.id,
          type: trigger.type,
        }),
        error,
      )
      if (await deliveryOwnsScheduledOccurrence(prisma, { dedupeKey, triggerId: trigger.id })) {
        await settleDeliveryOwnedScheduledClaim(prisma, {
          claimId: trigger.schedulerClaimId,
          config: trigger.config,
          from: trigger.nextRunAt,
          now,
          triggerId: trigger.id,
          type: trigger.type,
        })
      } else {
        await deferScheduledTriggerClaim(prisma, {
          claimId: trigger.schedulerClaimId,
          now,
          triggerId: trigger.id,
        })
      }
    }
  }
}
