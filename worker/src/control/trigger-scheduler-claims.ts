import { randomUUID } from 'node:crypto'
import { Prisma, type PrismaClient } from '@prisma/client'
import { buildNextScheduledRunAt, isOneOffConfig } from '@nessie/runtime'
import type { AgentTriggerType } from '@nessie/schemas'

const DEFAULT_SCHEDULER_LEASE_MS = 60_000

type ClaimedScheduledTrigger = {
  agentId: string | null
  config: unknown
  id: string
  launchRevision: string
  nextRunAt: Date
  schedulerClaimId: string
  /** Read with the claim, so the fire runs where the trigger reports when it starts. */
  reportThreadId: string | null
  targetChannelId: string | null
  targetThreadId: string | null
  type: AgentTriggerType
  workflowInstallationId: string | null
}

export const claimDueScheduledTriggers = async (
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
        at."launch_revision" AS "launchRevision",
        at."next_run_at" AS "nextRunAt",
        at."scheduler_claim_id" AS "schedulerClaimId",
        at."report_thread_id" AS "reportThreadId",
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
export const settleRecurringClaim = (input: {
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

export const finalizeScheduledTriggerClaim = async (
  prisma: PrismaClient,
  claimed: ClaimedScheduledTrigger,
  input?: {
    nextRunAt: Date | null
    settleUnhealthy?: boolean
    status?: 'active' | 'error' | 'paused'
  },
): Promise<void> => {
  // An edit can win after the fire commits. Release only our claim and preserve the edited cadence.
  const canSettle = input ? Prisma.sql`
    config = ${JSON.stringify(claimed.config)}::jsonb AND next_run_at = ${claimed.nextRunAt}
    AND type = ${claimed.type}::"AgentTriggerType"
    AND agent_id IS NOT DISTINCT FROM ${claimed.agentId}::uuid
    AND target_channel_id IS NOT DISTINCT FROM ${claimed.targetChannelId}::uuid
    AND target_thread_id IS NOT DISTINCT FROM ${claimed.targetThreadId}::uuid
    AND workflow_installation_id IS NOT DISTINCT FROM ${claimed.workflowInstallationId}::uuid
    AND ((enabled AND status = 'active' AND launch_revision = ${claimed.launchRevision}) OR (${input.settleUnhealthy === true}
      AND status IN ('error', 'needs_reauthorization')))` : Prisma.sql`false`
  await prisma.$executeRaw(
    Prisma.sql`
      UPDATE "agent_triggers"
      SET
        "next_run_at" = CASE WHEN ${canSettle} THEN ${input?.nextRunAt ?? null}
          ELSE "next_run_at" END,
        "scheduler_claim_id" = NULL,
        "scheduler_claimed_at" = NULL,
        "status" = CASE
          WHEN (${canSettle}) AND "status" = 'active'
            THEN COALESCE(${input?.status ?? null}::"AgentTriggerStatus", "status")
          ELSE "status"
        END
      WHERE "id" = ${claimed.id}::uuid
        AND "scheduler_claim_id" = ${claimed.schedulerClaimId}::uuid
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
export const deferScheduledTriggerClaim = async (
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
export const deliveryOwnsScheduledOccurrence = async (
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

export const settleDeliveryOwnedScheduledClaim = async (
  prisma: PrismaClient,
  claimed: ClaimedScheduledTrigger,
  now: Date,
): Promise<void> => {
  const settled = settleRecurringClaim({ config: claimed.config, from: claimed.nextRunAt, now, type: claimed.type })
  await finalizeScheduledTriggerClaim(prisma, claimed, { ...settled, settleUnhealthy: true })
}
