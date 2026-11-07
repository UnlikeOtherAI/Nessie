import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { EXISTING_CODING_SESSION_OWNER_KEY } from '@nessie/schemas'

import { executorSessionAlertEventKey, executorSessionAlertReason } from '../src/executor-session-alerts.js'
import type { ExecutorSessionTransition } from '../src/executor-session-changes.js'

const since = '2026-11-07T10:00:00.000Z'
const wait = (extra: Partial<{ count: number; answerable: boolean; since: string }> = {}) => ({
  kind: 'approval' as const, count: 1, answerable: true, since, ...extra,
})

const transition = (
  before: Partial<NonNullable<ExecutorSessionTransition['before']>> | null,
  after: Partial<ExecutorSessionTransition>,
): ExecutorSessionTransition => ({
  executorId: randomUUID(), sessionId: randomUUID(), ownerKey: `sha256:${'a'.repeat(64)}`,
  before: before ? { status: 'working', pending: null, turn: 1, lastTurnEndedAt: null, ...before } : null,
  status: 'working', pending: null, turn: 1, lastTurnEndedAt: null, updatedAt: '2026-11-07T10:01:00.000Z',
  ...after,
})

test('a wait the owner can answer alerts once per wait', () => {
  assert.equal(executorSessionAlertReason(transition({}, { status: 'waiting_for_input', pending: wait() })), 'waiting')
  assert.equal(executorSessionAlertReason(transition(null, { status: 'waiting_for_input', pending: wait() })),
    'waiting', 'a session first seen waiting')
  assert.equal(executorSessionAlertReason(transition({ status: 'waiting_for_input', pending: wait() },
    { status: 'waiting_for_input', pending: wait({ count: 2 }) })), null, 'a second request joins the same wait')
  assert.equal(executorSessionAlertReason(transition({ status: 'waiting_for_input', pending: wait({ count: 2 }) },
    { status: 'waiting_for_input', pending: wait({ since: '2026-11-07T10:05:00.000Z' }) })), null,
  'answering the first of two moves `since` to the second, which the owner was already told of')
  assert.equal(executorSessionAlertReason(transition({ status: 'working' },
    { status: 'waiting_for_input', pending: wait({ since: '2026-11-07T10:05:00.000Z' }) })), 'waiting',
  'a new wait after the last one was answered')
  assert.equal(executorSessionAlertReason(transition({ status: 'waiting_for_input', pending: wait({ answerable: false }) },
    { status: 'waiting_for_input', pending: wait({ count: 2 }) })), 'waiting',
  'the first request the owner can answer, beside one held by another app')
  assert.equal(executorSessionAlertReason(transition({}, { status: 'waiting_for_input',
    pending: wait({ answerable: false }) })), null, 'nothing the owner could answer from Nessie')
})

test('a running session finishing a turn, failing or closing alerts; anything else does not', () => {
  assert.equal(executorSessionAlertReason(transition({}, { status: 'waiting_for_input' })), 'turn_finished')
  assert.equal(executorSessionAlertReason(transition({ status: 'waiting_for_input', turn: 1 },
    { status: 'waiting_for_input', turn: 2, lastTurnEndedAt: new Date(since) })), 'turn_finished',
  'a turn that began and ended between two reports')
  assert.equal(executorSessionAlertReason(transition({ status: 'waiting_for_input' },
    { status: 'waiting_for_input' })), null)
  assert.equal(executorSessionAlertReason(transition({}, { status: 'failed' })), 'failed')
  assert.equal(executorSessionAlertReason(transition({ status: 'starting' }, { status: 'closed' })), 'closed')
  assert.equal(executorSessionAlertReason(transition({ status: 'closed' }, { status: 'closed' })), null)
  assert.equal(executorSessionAlertReason(transition({ status: 'unknown' }, { status: 'failed' })), null,
    'a saved conversation was never running')
  assert.equal(executorSessionAlertReason(transition(null, { status: 'failed' })), null, 'first seen already failed')
  assert.equal(executorSessionAlertReason(transition({}, { status: 'interrupted' })), null)
})

test('a session open in its own app never alerts', () => {
  const external = { ownerKey: EXISTING_CODING_SESSION_OWNER_KEY }
  for (const after of [{ status: 'waiting_for_input' as const }, { status: 'failed' as const },
    { status: 'closed' as const }, { status: 'waiting_for_input' as const, pending: wait() }]) {
    assert.equal(executorSessionAlertReason(transition({}, { ...external, ...after })), null)
  }
})

test('event keys name the transition, so a retried report writes nothing twice', () => {
  const waiting = transition({}, { status: 'waiting_for_input', pending: wait() })
  assert.equal(executorSessionAlertEventKey(waiting, 'waiting'),
    `executor-session:${waiting.executorId}:${waiting.sessionId}:waiting:${Date.parse(since)}`)
  const failed = transition({}, { status: 'failed' })
  assert.equal(executorSessionAlertEventKey(failed, 'failed'),
    `executor-session:${failed.executorId}:${failed.sessionId}:failed:${Date.parse(failed.updatedAt)}`)
})
