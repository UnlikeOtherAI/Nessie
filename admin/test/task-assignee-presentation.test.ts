import assert from 'node:assert/strict'
import test from 'node:test'
import { initializeLocalization } from '../src/i18n/i18n'
import { canonicalTaskAssigneeLabel } from '../src/components/features/projects/kanban/task-assignee-presentation'
import type { TaskRecord } from '../src/facades/tasks/hooks'

await initializeLocalization()
const task = { assigneeUserId: 'person', assigneeName: null } as TaskRecord
test('an unchanged human assignment retains canonical names or neutral null presentation', () => {
  for (const assigneeName of ['Žofie Černá 🍵', '李明', null]) {
    assert.equal(canonicalTaskAssigneeLabel({ ...task, assigneeName }, { id: 'person', kind: 'user' }, true),
      assigneeName ?? 'Unknown user')
  }
  assert.equal(task.assigneeName, null)
  assert.equal(task.assigneeUserId, 'person')
})
test('local, delegated, agent and changed draft selections retain their own attribution rules', () => {
  assert.equal(canonicalTaskAssigneeLabel(task, { id: 'person', kind: 'user' }, false), undefined)
  assert.equal(canonicalTaskAssigneeLabel({ ...task, assigneeDelegated: true },
    { id: 'person', kind: 'user' }, true), undefined)
  assert.equal(canonicalTaskAssigneeLabel(task, { id: 'person', kind: 'agent' }, true), undefined)
  assert.equal(canonicalTaskAssigneeLabel(task, { id: 'different', kind: 'user' }, true), undefined)
  assert.equal(canonicalTaskAssigneeLabel(task, null, true), undefined)
})
