import { Prisma } from '@prisma/client'

/**
 * What a ticket's work costs, metered and never limited
 * (docs/standards/ticket-work-machine-access.md; docs/standards/tech-and-run-budgets.md
 * → ticket work). Each addition is the coding cost the machine reported for
 * one of the ticket's sessions since it was last counted — on its heartbeat
 * (`ticket-work-heartbeat-costs.ts`) and in every coding answer that carries
 * one (a send, a status read, a review) — and lands on the record's
 * `costUsd`. A record a historical standing policy binds while that policy is
 * live also adds to the policy's day (`executor_standing_policy_daily_spend`).
 * No total stops, queues or refuses the work.
 */

export const utcDay = (at: Date): Date => new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate()))

/**
 * Add spend to a record, and to its live policy's day, in one transaction. A
 * record no live policy binds keeps its own total only.
 */
export const addTicketWorkCostInTransaction = async (
  tx: Prisma.TransactionClient,
  input: { deltaUsd: number; now?: Date; workId: string },
): Promise<void> => {
  if (!(input.deltaUsd > 0)) return
  const delta = new Prisma.Decimal(input.deltaUsd.toFixed(8))
  const work = await tx.agentTicketWork.update({
    where: { id: input.workId },
    data: { costUsd: { increment: delta } },
    select: { policyId: true, policy: { select: { status: true } } },
  })
  if (!work.policyId || work.policy?.status !== 'live') return
  const day = utcDay(input.now ?? new Date())
  await tx.$executeRaw(Prisma.sql`
    INSERT INTO executor_standing_policy_daily_spend (policy_id, day, cost_usd, updated_at)
    VALUES (${work.policyId}::uuid, ${day.toISOString().slice(0, 10)}::date, ${delta}, now())
    ON CONFLICT (policy_id, day)
    DO UPDATE SET cost_usd = executor_standing_policy_daily_spend.cost_usd + EXCLUDED.cost_usd, updated_at = now()`)
}
