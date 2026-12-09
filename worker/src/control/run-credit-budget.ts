import type { PrismaClient } from '@prisma/client'
import { notifyQueueTopic } from '@nessie/db'
import {
  RunCreditBudgetPrepareJobPayloadSchema,
  type RunCreditBudgetPrepareJobPayload,
} from '@nessie/schemas'

/**
 * Release a run an earlier admission held for its credit cap.
 *
 * A credit cap is advice to the run and never a hold
 * (docs/standards/tech-and-run-budgets.md → "Credit caps are advice"), so
 * admission no longer writes `budget_held` rows or this job. Rows admitted
 * before that still carry a pending preparation job; it releases the run to
 * `pending` without registering anything with UnlikeOtherAI, so the held work
 * runs once this ships. A run already released, running or finished is left
 * alone.
 */
export async function prepareRunCreditBudget(
  prisma: Pick<PrismaClient, 'queueJob' | '$executeRaw'>,
  rawPayload: RunCreditBudgetPrepareJobPayload,
): Promise<void> {
  const { runId } = RunCreditBudgetPrepareJobPayloadSchema.parse(rawPayload)
  const released = await prisma.queueJob.updateMany({
    where: { topic: 'run.execute', status: 'budget_held',
      payload: { path: ['runId'], equals: runId } },
    data: { status: 'pending' },
  })
  if (released.count > 0) await notifyQueueTopic(prisma, 'run.execute')
}
