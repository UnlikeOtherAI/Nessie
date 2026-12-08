import assert from 'node:assert/strict'
import test from 'node:test'
import { QueueRetryAfterError } from '@nessie/runtime'
import { GoalBudgetError } from '@nessie/team-admin'
import { isFatalToolExecutionError } from '../tool-execution-errors.js'
import { rethrowRootBudgetAdmission } from './root-budget-retry.js'

test('temporary root contention preserves the queue control signal through tool batches', () => {
  assert.throws(() => rethrowRootBudgetAdmission(new GoalBudgetError('GOAL_CAPACITY_HELD', 'reserved')), error => {
    assert(error instanceof QueueRetryAfterError)
    assert.equal(error.delayMs, 1000)
    assert.equal(isFatalToolExecutionError(error), true)
    return true
  })
  const stopped = new GoalBudgetError('GOAL_NOT_ACTIVE', 'Goal spending is suspended')
  assert.throws(() => rethrowRootBudgetAdmission(stopped), error => error === stopped)
})
