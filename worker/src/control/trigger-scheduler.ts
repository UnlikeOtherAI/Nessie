import { claimDueScheduledTriggers, finalizeScheduledTriggerClaim, deferScheduledTriggerClaim,
  deliveryOwnsScheduledOccurrence, settleDeliveryOwnedScheduledClaim, settleRecurringClaim } from './trigger-scheduler-claims.js'
import { isJsonRecord, type HumanAuthorityAdmission } from '@nessie/runtime'
import type { PrismaClient } from '@prisma/client'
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

export const sweepDueScheduledTriggers = async (
  prisma: PrismaClient,
  input: {
    humanAuthorityAdmission?: HumanAuthorityAdmission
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

    const exactMessage = isJsonRecord(trigger.config) && trigger.config.scheduledMessage !== undefined
    const dedupeKey = `scheduled:${trigger.id}:${trigger.nextRunAt.toISOString()}`
      // Revision zero retains receipts written before the migration, including
      // a completed delivery whose worker died before advancing its cadence.
      + (exactMessage && trigger.scheduleRevision > 0 ? `:revision:${trigger.scheduleRevision}` : '')
    const payload = {
      ...(exactMessage ? { exactScheduledMessage: true } : {}),
      scheduleRevision: trigger.scheduleRevision,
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
        humanAuthorityAdmission: input.humanAuthorityAdmission,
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
        schedulerClaimId: trigger.schedulerClaimId,
        humanAuthorityAdmission: input.humanAuthorityAdmission,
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
