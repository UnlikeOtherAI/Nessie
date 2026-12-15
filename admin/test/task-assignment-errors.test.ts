import assert from 'node:assert/strict'
import test from 'node:test'
import { ApiClientError } from '@nessie/client-core'
import type { TFunction } from 'i18next'
import { taskAssignmentError } from '../src/components/features/projects/kanban/task-assignment-errors.js'

const t = ((key: string) => key) as TFunction<'projects'>
test('an unlinked assignee refusal names assignment and never renders private server details', () => {
  const cause = new ApiClientError('private provider details', 'ASSIGNEE_NOT_LINKED', 409)
  assert.equal(taskAssignmentError(cause, t), 'taskDialog.assigneeNotLinked')
  assert.equal(taskAssignmentError(new ApiClientError('other refusal', 'FORBIDDEN', 403), t), null)
  assert.equal(taskAssignmentError(new Error('ASSIGNEE_NOT_LINKED'), t), null)
})
