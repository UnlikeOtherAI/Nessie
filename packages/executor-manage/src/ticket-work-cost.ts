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
  const dayKey = utcDay(input.now ?? new Date()).toISOString().slice(0, 10)
  const scopeKey = `${work.policyId}:${dayKey}`
  await tx.$executeRaw(Prisma.sql`
    INSERT INTO system_cursors (namespace, scope_key, group_key, cursor_text, updated_at)
    VALUES ('executor_policy_daily_spend', ${scopeKey}, ${work.policyId}, ${delta}::text, now())
    ON CONFLICT (namespace, scope_key)
    DO UPDATE SET cursor_text = (COALESCE(system_cursors.cursor_text::numeric, 0) + ${delta})::text, updated_at = now()`)
}
