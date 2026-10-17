import assert from 'node:assert/strict'
import test from 'node:test'
import { TaskSetError } from '@nessie/team-admin'
import { classifyTaskSetFailure } from './execute.js'

test('a temporary task-set authority failure remains waiting and recoverable', () => {
  const outcome = classifyTaskSetFailure(new TaskSetError(
    'TASK_SET_AUTHORITY_UNAVAILABLE', 'Current team access could not be verified.', 503, true,
  ))
  assert.deepEqual(outcome, { reason: 'task_set_authority_unavailable', waiting: true })
})
