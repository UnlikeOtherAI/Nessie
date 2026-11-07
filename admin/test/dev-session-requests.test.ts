import assert from 'node:assert/strict'
import test from 'node:test'
import type { ExecutorSessionRequest } from '@nessie/schemas'

import {
  answeredHere, answerRefusalKey, approvalDecisions, approvalDeclinedByMessage, draftValues, orderSessionRequests,
  questionAnswer, questionAnswered, settledOutcomeKey,
} from '../src/components/features/executors/executor-session-requests'
import { actionRefusal } from '../src/facades/executors/session-actions'
import { ApiClientError } from '@nessie/client-core'

const request = (id: string, patch: Partial<ExecutorSessionRequest> = {}): ExecutorSessionRequest => ({
  answerable: true, id, kind: 'command', openedAt: '2026-11-05T12:00:00.000Z', status: 'pending', title: id, ...patch,
})

test('settled requests come first and what still waits comes last, each oldest first', () => {
  const { pending, settled } = orderSessionRequests([
    request('later', { openedAt: '2026-11-05T12:05:00.000Z' }),
    request('done', { status: 'answered' }),
    request('first', { openedAt: '2026-11-05T12:01:00.000Z' }),
  ])
  assert.deepEqual(pending.map((entry) => entry.id), ['first', 'later'])
  assert.deepEqual(settled.map((entry) => entry.id), ['done'])
})

test('an approval offers the provider’s own answers, or the two every provider takes', () => {
  assert.deepEqual(approvalDecisions(request('a', { decisions: ['accept', 'accept_for_session', 'decline', 'cancel'] })),
    ['accept', 'accept_for_session', 'decline', 'cancel'])
  assert.deepEqual(approvalDecisions(request('b')), ['accept', 'decline'])
})

test('a typed message declines the oldest approval Nessie can answer, never a question or one held elsewhere', () => {
  assert.equal(approvalDeclinedByMessage([
    request('question', { kind: 'question', openedAt: '2026-11-05T11:00:00.000Z' }),
    request('elsewhere', { answerable: false, openedAt: '2026-11-05T11:30:00.000Z' }),
    request('files', { kind: 'file_change', openedAt: '2026-11-05T11:45:00.000Z' }),
    request('command'),
  ])?.id, 'files')
  assert.equal(approvalDeclinedByMessage([request('no-decline', { decisions: ['accept', 'cancel'] })]), null)
  assert.equal(approvalDeclinedByMessage([request('settled', { status: 'answered' })]), null)
})

test('a settled card says what happened, from the computer’s reason or the answer given here', () => {
  assert.equal(settledOutcomeKey(request('a', { reason: 'turn_interrupted', status: 'cancelled' })), 'interrupted')
  assert.equal(settledOutcomeKey(request('b', { reason: 'provider_exited', status: 'expired' })), 'providerExited')
  assert.equal(settledOutcomeKey(request('c', { reason: 'executor_restarted', status: 'expired' })), 'computerRestarted')
  assert.equal(settledOutcomeKey(request('d', { reason: 'answered_elsewhere', status: 'answered' })), 'answeredElsewhere')
  assert.equal(settledOutcomeKey(request('e', { status: 'answered' }), { decision: 'accept_for_session' }),
    'accept_for_session')
  assert.equal(settledOutcomeKey(request('f', { status: 'answered' })), 'answered', 'after a reload nothing is guessed')
  assert.equal(settledOutcomeKey(request('g', { destination: '.env', kind: 'secret', status: 'answered' }),
    { kind: 'secret' }), 'secretSaved')
  assert.equal(settledOutcomeKey(request('h', { decision: 'decline', status: 'answered' })), 'declined',
    'a decision the computer recorded is said without "you"')
  assert.equal(settledOutcomeKey(request('i', { decision: 'cancel', status: 'answered' })), 'declinedAndStopped')
  assert.equal(settledOutcomeKey(request('j', { destination: '.env', kind: 'secret', status: 'answered' })), 'secretSaved')
})

test('a question’s answer is the chosen labels and the person’s own words, in the question’s order', () => {
  const question = {
    allowCustomAnswer: true, id: 'db', multiSelect: true, question: 'Which database?', secret: false,
    options: [{ label: 'Postgres' }, { label: 'SQLite' }],
  }
  assert.deepEqual(draftValues(question, { chosen: [1, 0], own: ' and Redis ' }), ['SQLite', 'Postgres', 'and Redis'])
  assert.equal(questionAnswered(question), false)
  const closed = { ...question, allowCustomAnswer: false }
  assert.deepEqual(draftValues(closed, { chosen: [], own: 'ignored' }), [], 'own words only where they are allowed')
  const free = { ...question, id: 'pool', options: [] }
  assert.deepEqual(draftValues(free, { chosen: [], own: 'Use the existing pool' }), ['Use the existing pool'])
  const masked = { ...question, options: [], secret: true }
  assert.deepEqual(draftValues(masked, { chosen: [], own: ' s3cr3t ' }), [' s3cr3t '], 'a secret is sent as typed')
  assert.deepEqual(questionAnswer(request('q', { kind: 'question', questions: [question, free] }), {
    db: { chosen: [0], own: '' }, [free.id]: { chosen: [], own: 'x' },
  }), { answers: [{ questionId: 'db', values: ['Postgres'] }, { questionId: 'pool', values: ['x'] }], requestId: 'q' })
})

test('each refusal of an answer reads as what happened, and an unknown one as a plain refusal', () => {
  assert.equal(answerRefusalKey('EXECUTOR_SESSION_REQUEST_NOT_PENDING'), 'notPending')
  assert.equal(answerRefusalKey('EXECUTOR_SESSION_REQUEST_NOT_ANSWERABLE'), 'notAnswerable')
  assert.equal(answerRefusalKey('EXECUTOR_SESSION_REQUEST_ALREADY_ANSWERED'), 'alreadyAnswered')
  assert.equal(answerRefusalKey('EXECUTOR_SESSION_ANSWER_INVALID'), 'invalid')
  assert.equal(answerRefusalKey('EXECUTOR_STATE_TRANSITION_INVALID'), 'unavailable')
  assert.equal(answerRefusalKey('EXECUTOR_CODING_SESSION_NOT_FOUND'), 'other')
})

test('only an outright refusal is said without Retry; anything that may have reached the server keeps it', () => {
  const refusal = (status: number, code?: string) => new ApiClientError('refused', code, status)
  assert.equal(actionRefusal(refusal(409, 'EXECUTOR_SESSION_REQUEST_NOT_PENDING')), 'EXECUTOR_SESSION_REQUEST_NOT_PENDING')
  assert.equal(actionRefusal(refusal(400, 'EXECUTOR_SESSION_ANSWER_INVALID')), 'EXECUTOR_SESSION_ANSWER_INVALID')
  assert.equal(actionRefusal(refusal(404)), 'UNKNOWN')
  assert.equal(actionRefusal(refusal(429, 'RATE_LIMITED')), null)
  assert.equal(actionRefusal(refusal(408)), null)
  assert.equal(actionRefusal(refusal(502)), null)
  assert.equal(actionRefusal(new TypeError('Failed to fetch')), null)
})

test('a refused answer is not this page’s answer: the settled card says what really happened', () => {
  const answered = request('a', { decision: 'accept', status: 'answered' })
  assert.equal(answeredHere({ decision: 'accept' }), true)
  assert.equal(answeredHere({ kind: 'refused' }), false)
  assert.equal(answeredHere(undefined), false)
  assert.equal(settledOutcomeKey(answered, { kind: 'refused' }), 'approved', 'said without “you”')
  assert.equal(settledOutcomeKey(request('b', { reason: 'answered_elsewhere', status: 'answered' }), { kind: 'refused' }),
    'answeredElsewhere')
})

test('once the server has an answer, nothing typed masked stays in the page’s copy of it', async () => {
  const { withoutSecrets } = await import('../src/facades/executors/session-actions')
  const id = '11111111-0000-4000-8000-000000000002'
  assert.equal(withoutSecrets({ answer: { decision: 'accept', requestId: 'r' }, id, kind: 'answer' }), undefined,
    'a decision is kept as it was sent')
  assert.equal(withoutSecrets({ answer: { answers: [{ questionId: 'db', values: ['Postgres'] }], requestId: 'r' },
    id, kind: 'answer' }, ['token']), undefined, 'an answer with nothing masked is kept')
  assert.deepEqual(withoutSecrets({ answer: { requestId: 'r', secret: 'hunter2' }, id, kind: 'answer' }),
    { answer: { requestId: 'r' }, id, kind: 'answer' })
  assert.deepEqual(withoutSecrets({ answer: { answers: [{ questionId: 'db', values: ['Postgres'] },
    { questionId: 'token', values: ['hunter2'] }], requestId: 'r' }, id, kind: 'answer' }, ['token']),
  { answer: { answers: [{ questionId: 'db', values: ['Postgres'] }], requestId: 'r' }, id, kind: 'answer' })
})
