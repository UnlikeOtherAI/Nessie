import assert from 'node:assert/strict'
import test from 'node:test'

import {
  TASK_LIST_PRESENTATION_MAX_TASKS,
  TASK_LIST_PRESENTATION_SCHEMA_VERSION,
  TaskListPresentationSchema,
  readTaskListPresentation,
} from '../task-list-presentation.js'

const A = '11111111-1111-4111-8111-111111111111'
const B = '22222222-2222-4222-8222-222222222222'

const list = { schemaVersion: TASK_LIST_PRESENTATION_SCHEMA_VERSION, taskIds: [A, B] }

test('a ticket list carries ids and its version, nothing a card could go stale on', () => {
  assert.equal(TaskListPresentationSchema.safeParse(list).success, true)
  // Strict: a title or priority stored here would be a snapshot of the ticket.
  assert.equal(TaskListPresentationSchema.safeParse({ ...list, titles: ['x'] }).success, false)
  assert.equal(TaskListPresentationSchema.safeParse({ ...list, taskIds: [] }).success, false)
  assert.equal(TaskListPresentationSchema.safeParse({ ...list, taskIds: [A, A] }).success, false)
  assert.equal(TaskListPresentationSchema.safeParse({ ...list, taskIds: ['nope'] }).success, false)
  const tooMany = Array.from(
    { length: TASK_LIST_PRESENTATION_MAX_TASKS + 1 },
    (_, index) => `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
  )
  assert.equal(TaskListPresentationSchema.safeParse({ ...list, taskIds: tooMany }).success, false)
})

test('reading a ticket list off message metadata never throws', () => {
  assert.deepEqual(readTaskListPresentation({ taskListPresentation: list }), list)
  for (const metadata of [null, undefined, 'text', [], {}, { taskListPresentation: { taskIds: [A] } }]) {
    assert.equal(readTaskListPresentation(metadata), null)
  }
})
