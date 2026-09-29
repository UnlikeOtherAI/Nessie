import assert from 'node:assert/strict'
import test from 'node:test'

import {
  isTaskHierarchyErrorCode,
  TASK_HIERARCHY_ERROR_CODES,
  TASK_HIERARCHY_ERROR_FIELDS,
  taskHierarchyRefusalSentence,
} from '../task-hierarchy.js'
import { BoardTasksResponseSchema, EpicSummarySchema, TaskDetailRecordSchema } from '../task-records.js'
import { TicketTriggerSkipReasonSchema, ticketTriggerSkipSentence } from '../ticket-triggers.js'
import { TICKET_WORK_NOTICE_SKIP_REASONS } from '../ticket-work-view.js'

const EPIC = '5ab16b7f-8293-44a5-9fb6-c7d8ef9a0b12'
const TYPE = '4fa05a6e-7182-4394-8ea5-b6c7de8f9a01'

test('every hierarchy refusal has one sentence every door says, and names its field', () => {
  assert.deepEqual([...TASK_HIERARCHY_ERROR_CODES].sort(), [
    'EPIC_CANNOT_HAVE_PARENT', 'EPIC_HAS_CHILDREN', 'EPIC_NOT_IN_ITERATION', 'PARENT_CLOSED',
    'PARENT_NOT_EPIC', 'PARENT_NOT_FOUND', 'PARENT_OTHER_BOARD',
  ])
  const sentences = TASK_HIERARCHY_ERROR_CODES.map((error) => taskHierarchyRefusalSentence({ error }))
  assert.equal(new Set(sentences).size, sentences.length, 'no two refusals read the same')
  for (const sentence of sentences) assert.match(sentence, /^[A-Z].*\.$/)
  assert.deepEqual([...TASK_HIERARCHY_ERROR_FIELDS], ['parentTaskId', 'typeId', 'iterationId', 'columnId'])
  assert.ok(isTaskHierarchyErrorCode('PARENT_NOT_EPIC'))
  assert.ok(!isTaskHierarchyErrorCode('TYPE_NOT_ON_BOARD'))
  assert.ok(!isTaskHierarchyErrorCode(undefined))
})

test('an epic holding tickets counts them, and says what to do for a type change or a move', () => {
  assert.equal(
    taskHierarchyRefusalSentence({ error: 'EPIC_HAS_CHILDREN', count: 1 }),
    'This epic holds 1 ticket, so it must keep an epic type. Take its tickets out of it first.',
  )
  assert.equal(
    taskHierarchyRefusalSentence({ error: 'EPIC_HAS_CHILDREN', count: 5 }, { moving: true }),
    'This epic holds 5 tickets, so it cannot move to another board. Move its tickets or take them out of it first.',
  )
})

test('a board read carries its epics, and one that predates them reads as none', () => {
  const summary = {
    id: EPIC,
    title: 'Payments revamp',
    type: { id: TYPE, name: 'Epic', systemNameKey: 'epic', role: 'epic', color: '#8b5cf6', icon: 'epic' },
    status: 'in_progress',
    archivedAt: null,
    columnId: null,
    progress: { total: 7, done: 3 },
  }
  assert.deepEqual(EpicSummarySchema.parse(summary), summary)
  assert.equal(EpicSummarySchema.safeParse({ ...summary, progress: { total: 1, done: -1 } }).success, false)
  assert.deepEqual(BoardTasksResponseSchema.parse({ tasks: [], truncated: false }).epics, [])
  assert.equal(BoardTasksResponseSchema.parse({ tasks: [], truncated: false, epics: [summary] }).epics[0]?.id, EPIC)
  assert.ok(TaskDetailRecordSchema.shape.parent, 'the detail names its epic')
})

test('an epic\'s skip is a ticket-work reason with its sentence, and shows on the work chip', () => {
  assert.equal(TicketTriggerSkipReasonSchema.parse('epic_ticket'), 'epic_ticket')
  assert.equal(
    ticketTriggerSkipSentence('epic_ticket'),
    'This is an epic, so work did not start. Move one of its tickets into the column instead.',
  )
  assert.ok((TICKET_WORK_NOTICE_SKIP_REASONS as readonly string[]).includes('epic_ticket'))
})
