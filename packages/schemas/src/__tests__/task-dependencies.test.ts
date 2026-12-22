import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { TicketActivityKindSchema } from '../activity-reads.js'
import {
  AddTaskDependenciesBodySchema, isOpenDependency, isTaskDependencyErrorCode, TASK_DEPENDENCY_LIMIT,
  taskDependencyRefusalSentence,
} from '../task-dependencies.js'
import { DependenciesChangedTaskEventPayloadSchema } from '../task-events.js'
import { TaskRecordSchema } from '../task-records.js'
import { TICKET_INHERITED_TOOL_IDS, ticketInheritedToolPolicyValue } from '../ticket-tool-grants.js'

test('a batch names between one ticket and the limit, and nothing else', () => {
  const ids = (count: number) => Array.from({ length: count }, () => randomUUID())
  assert.equal(AddTaskDependenciesBodySchema.safeParse({ dependsOnTaskIds: ids(1) }).success, true)
  assert.equal(AddTaskDependenciesBodySchema.safeParse({ dependsOnTaskIds: ids(TASK_DEPENDENCY_LIMIT) }).success, true)
  for (const refused of [{}, { dependsOnTaskIds: [] }, { dependsOnTaskIds: ids(TASK_DEPENDENCY_LIMIT + 1) },
    { dependsOnTaskIds: ['ERP-42'] }, { dependsOnTaskIds: ids(1), taskId: randomUUID() }]) {
    assert.equal(AddTaskDependenciesBodySchema.safeParse(refused).success, false)
  }
})

test('a ticket waits until the other one is done or cancelled', () => {
  assert.equal(isOpenDependency('inbox'), true)
  assert.equal(isOpenDependency('in_progress'), true)
  assert.equal(isOpenDependency('failed'), true)
  assert.equal(isOpenDependency('done'), false)
  assert.equal(isOpenDependency('cancelled'), false)
})

test('a circle is told with the tickets it runs through, or without them when they are not the reader’s', () => {
  const dependsOnTaskId = randomUUID()
  const path = [{ id: dependsOnTaskId, key: 'ERP-1', title: 'First' }, { id: randomUUID(), key: null, title: 'Second' }]
  assert.match(taskDependencyRefusalSentence({ error: 'DEPENDENCY_CYCLE', dependsOnTaskId, path }), /ERP-1 → Second/)
  const withheld = taskDependencyRefusalSentence({ error: 'DEPENDENCY_CYCLE', dependsOnTaskId })
  assert.match(withheld, new RegExp(dependsOnTaskId))
  assert.doesNotMatch(withheld, /→/)
  assert.equal(isTaskDependencyErrorCode('DEPENDENCY_CYCLE'), true)
  assert.equal(isTaskDependencyErrorCode('NOT_FOUND'), false)
})

test('history needs a ticket added or removed', () => {
  const by = randomUUID()
  const event = (added: string[], removed: string[]) => DependenciesChangedTaskEventPayloadSchema.safeParse({
    by, origin: { kind: 'session' }, added, removed }).success
  assert.equal(event([randomUUID()], []), true)
  assert.equal(event([], []), false)
  assert.equal(TicketActivityKindSchema.parse('dependencies_changed'), 'dependencies_changed')
})

test('a ticket record from an older replica parses with no key and no open dependencies', () => {
  assert.equal(TaskRecordSchema.shape.key.parse(undefined), null)
  assert.equal(TaskRecordSchema.shape.number.parse(undefined), null)
})

test('ticket write access carries the dependency tool, and read access does not', () => {
  assert.ok(TICKET_INHERITED_TOOL_IDS.includes('ticket_dependencies_update'))
  assert.equal(ticketInheritedToolPolicyValue('ticket_dependencies_update', { ticket_list: true }), undefined)
  assert.equal(ticketInheritedToolPolicyValue('ticket_dependencies_update', { ticket_update: true }), true)
})
