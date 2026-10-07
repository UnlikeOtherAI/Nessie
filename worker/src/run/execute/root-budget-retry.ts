import { QueueRetryAfterError } from '@nessie/runtime'
import { GoalBudgetError } from '@nessie/team-admin'

/** A concurrent reservation is temporary contention, not a failed tool or exhausted Goal. */
export const rethrowRootBudgetAdmission = (error: unknown): never => {
  if (error instanceof GoalBudgetError && error.code === 'GOAL_CAPACITY_HELD') {
    const retry = new QueueRetryAfterError('Shared root capacity is reserved by another active call', 1000,
      { cause: error })
    // Tool batches must preserve this control signal through the existing queue/lease path.
    Object.assign(retry, { fatalToolExecution: true })
    throw retry
  }
  throw error
}
