import assert from 'node:assert/strict'
import test from 'node:test'
import { batchJobActions } from '../src/components/features/task-sets/batch-job-actions'

const resume = (currentItemId: string | null) => batchJobActions({
  status: 'paused', deliveryStatus: 'none', currentItemId,
}).find((offered) => offered.action === 'resume')

test('Resume waits until the item of a paused batch job has stopped', () => {
  assert.equal(resume('item-1')?.waiting, true)
  assert.equal(resume(null)?.waiting, false)
})
