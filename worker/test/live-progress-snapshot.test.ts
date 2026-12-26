import assert from 'node:assert/strict'
import test from 'node:test'

import { withoutWords } from '../src/control/live-progress/delivery.js'
import { readTodoProgress, type TodoProgressRow } from '../src/control/live-progress/snapshot.js'

type Step = TodoProgressRow['steps'][number]
const step = (title: string, status: Step['status'], progress: Step['progress'] = null): Step =>
  ({ title, status, progress })
const todo = (steps: Step[], change: Partial<TodoProgressRow> = {}): TodoProgressRow => ({
  agentId: 'agent', teamId: 'team', principalUserId: null, title: 'Ship release 2.4', status: 'running',
  activeRun: { status: 'running' }, steps, ...change,
})

test('a checklist counts its steps and the counted work inside the running one', () => {
  const content = readTodoProgress(todo([step('Build', 'completed'), step('Skip me', 'skipped'),
    step('Check invoices', 'running', { done: 30, total: 60, unit: 'invoices' }), step('Publish', 'pending')]))
  assert.deepEqual(content, { state: 'working', parts: 'steps', title: 'Ship release 2.4', detail: 'Check invoices',
    detailKey: null, done: 1, total: 3, fraction: 1.5 / 3, stepDone: 30, stepTotal: 60, stepUnit: 'invoices' })
})

test('between an agent\'s turns the work is waiting, on the step it will do next', () => {
  const content = readTodoProgress(todo([step('Build', 'completed'), step('Publish', 'pending')],
    { activeRun: { status: 'completed' } }))
  assert.equal(content.state, 'waiting')
  assert.equal(content.detail, 'Publish')
  assert.equal(readTodoProgress(todo([step('Build', 'pending')], { activeRun: null })).state, 'waiting')
})

test('a finished checklist is done, failed when nothing in it worked, stopped when called off', () => {
  const over = { activeRun: null, status: 'completed' as const }
  const done = readTodoProgress(todo([step('Build', 'completed'), step('Notify', 'failed')], over))
  assert.equal(done.state, 'done')
  assert.equal(done.fraction, 1)
  assert.equal(done.detail, null)
  assert.equal(readTodoProgress(todo([step('Build', 'failed')], over)).state, 'failed')
  assert.equal(readTodoProgress(todo([step('Build', 'pending')], { status: 'cancelled' })).state, 'stopped')
})

test('long titles are cut to what a notification carries', () => {
  const content = readTodoProgress(todo([step('🚀'.repeat(200), 'running')], { title: `${'a'.repeat(130)}\n b` }))
  assert.equal(content.title?.length, 120)
  assert.ok(content.title?.endsWith('…'))
  assert.ok((content.detail?.length ?? 0) <= 160)
  assert.doesNotMatch(content.detail ?? '', /[\uD800-\uDBFF](?![\uDC00-\uDFFF])/, 'no emoji is cut in half')
})

test('hidden message text keeps the counts and drops every word', () => {
  const content = withoutWords(readTodoProgress(todo([step('Check', 'running', { done: 1, total: 2, unit: 'invoices' })])))
  assert.deepEqual([content.title, content.detail, content.detailKey, content.stepUnit], [null, null, null, null])
  assert.deepEqual([content.stepDone, content.stepTotal, content.total], [1, 2, 1])
})
