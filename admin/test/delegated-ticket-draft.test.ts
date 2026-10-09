import assert from 'node:assert/strict'
import test, { before } from 'node:test'
import { displayedTaskAssignee, taskAssignmentWasEdited } from '../src/components/features/projects/kanban/task-dialog-draft.js'

import { initializeTestLocalization } from './support/localization-assertions.js'
import { delegatedTicketName, delegatedTicketAccessibleName } from '../src/components/shared/delegated-ticket-presentation.js'

before(initializeTestLocalization)

const owner = { id: 'canonical-owner', kind: 'user' as const }
const oldPrivate = { id: 'previously-visible-private-agent', kind: 'agent' as const }

test('restored private assignment references do not override the public owner when saving other fields', () => {
  assert.deepEqual(displayedTaskAssignee(true, owner, { assignee: oldPrivate }), owner)
  assert.deepEqual(displayedTaskAssignee(true, owner, { assignee: null }), owner)
})

test('deliberate reassignment and ordinary saved drafts keep their existing intent', () => {
  assert.equal(displayedTaskAssignee(true, owner, { assignee: null, assigneeTouched: true }), null)
  assert.deepEqual(displayedTaskAssignee(false, owner, { assignee: oldPrivate }), oldPrivate)
  const current = { assigneeDelegated: true, assigneeUserId: owner.id, assigneeAgentId: null }
  const next = { assigneeUserId: owner.id, assigneeAgentId: null }
  assert.equal(taskAssignmentWasEdited(current, undefined, next), false)
  assert.equal(taskAssignmentWasEdited(current, true, next), true, 'explicitly choosing the owner hands off to that person')
  assert.equal(taskAssignmentWasEdited({ ...current, assigneeDelegated: false }, true, next), false)
})

test('the resting owner has a star while accessible attribution explains delegation', () => {
  const person = { name: 'Canonical owner' }
  assert.equal(delegatedTicketName(person), 'Canonical owner ★')
  assert.equal(delegatedTicketAccessibleName(person), 'Canonical owner ★ (delegated)')
})
