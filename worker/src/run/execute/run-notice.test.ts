import assert from 'node:assert/strict'
import test from 'node:test'
import { readAgentMessageNoticeForMessage } from '@nessie/schemas'

const notice = { version: 1, key: 'paused', partial: true, continuable: true }
const delegated = {
  delegatedByAgentId: '00000000-0000-4000-8000-000000000001',
  delegatedFromRunId: '00000000-0000-4000-8000-000000000002',
  runStop: { notice },
}

test('only new typed notices opt into translation; old stop messages remain authored data', () => {
  assert.equal(readAgentMessageNoticeForMessage({ role: 'assistant', metadata: {
    runStop: { stopReason: 'paused', continuable: true },
  } }), null)
  assert.deepEqual(readAgentMessageNoticeForMessage({ role: 'assistant', metadata: { runStop: { notice } } }), notice)
})

test('a delegated mixed notice retains owner attribution without accepting ordinary human metadata', () => {
  assert.deepEqual(readAgentMessageNoticeForMessage({ role: 'user', metadata: delegated }), notice)
  for (const metadata of [{ runStop: { notice } }, { ...delegated, delegatedFromRunId: 'invalid' },
    { ...delegated, authorship: 'person' }]) {
    assert.equal(readAgentMessageNoticeForMessage({ role: 'user', metadata }), null)
  }
  assert.equal(readAgentMessageNoticeForMessage({ role: 'user', metadata: {
    ...delegated, agentFailureNotice: { key: 'provider_rejected' },
  } }), null)
})

test('a future key in an explicit version-one notice resolves to the generic failure', () => {
  assert.deepEqual(readAgentMessageNoticeForMessage({ role: 'assistant', metadata: {
    runStop: { notice: { version: 1, key: 'future_notice' } },
  } }), { key: 'unknown' })
})
