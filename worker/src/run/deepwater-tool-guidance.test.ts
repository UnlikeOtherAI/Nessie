import assert from 'node:assert/strict'
import test from 'node:test'

import { plannerResultGuidance } from './deepwater-tool-guidance.js'

const scope = (status: string, retryable = false) => ({
  id: 'rs_guidance', status: 'drafting',
  turn: { id: '00000000-0000-4000-8000-000000000001', seq: 1, status, author_kind: 'agent', retryable },
})

test('only pending or dispatching planner turns tell the agent to wait', () => {
  for (const status of ['pending', 'dispatching']) {
    assert.match(plannerResultGuidance(scope(status)), /working on this brief/)
    assert.match(plannerResultGuidance(scope(status)), /Do not poll/)
  }
  for (const status of ['complete', 'failed', 'cancelled']) {
    assert.doesNotMatch(plannerResultGuidance(scope(status)), /working on this brief|will be woken/)
  }
})

test('a settled reply is read with its transcript and a failure never masquerades as ongoing work', () => {
  assert.match(plannerResultGuidance(scope('complete')), /has replied/)
  assert.match(plannerResultGuidance(scope('complete')), /include_transcript: true/)
  assert.match(plannerResultGuidance(scope('failed')), /could not finish/)
  assert.match(plannerResultGuidance(scope('failed')), /Do not retry/)
  assert.match(plannerResultGuidance(scope('failed', true)), /do not silently repeat a paid turn/)
})

test('malformed and already launched responses never promise a planner wake', () => {
  assert.match(plannerResultGuidance({}), /may have been accepted/)
  assert.match(plannerResultGuidance({}), /Do not repeat the message/)
  for (const status of ['starting', 'running', 'complete', 'failed', 'cancelled', 'timed_out']) {
    const guidance = plannerResultGuidance({ ...scope('complete'), status })
    assert.doesNotMatch(guidance, /working on this brief|will be woken/)
    assert.match(guidance, new RegExp(`is ${status}`))
  }
})
