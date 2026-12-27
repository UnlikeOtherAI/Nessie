import assert from 'node:assert/strict'
import test from 'node:test'

import {
  draftForTicketBoard, patchTicketDraft, taskCreateDraftScope, type TaskDraft,
} from '../src/components/features/projects/kanban/task-dialog-draft'

test('new-task draft scope isolates projects and boards from each other', () => {
  const projectABoard1 = taskCreateDraftScope({ projectId: 'proj-a', boardId: 'board-1' })
  const projectABoard2 = taskCreateDraftScope({ projectId: 'proj-a', boardId: 'board-2' })
  const projectBBoard1 = taskCreateDraftScope({ projectId: 'proj-b', boardId: 'board-1' })
  const projectAOnly = taskCreateDraftScope({ projectId: 'proj-a' })
  const projectBOnly = taskCreateDraftScope({ projectId: 'proj-b' })

  assert.equal(projectABoard1, 'new:proj-a:board-1')
  assert.equal(projectABoard2, 'new:proj-a:board-2')
  assert.equal(projectBBoard1, 'new:proj-b:board-1')
  assert.equal(projectAOnly, 'new:proj-a')
  assert.equal(projectBOnly, 'new:proj-b')

  assert.notEqual(projectABoard1, projectBBoard1)
  assert.notEqual(projectABoard1, projectABoard2)
  assert.notEqual(projectAOnly, projectBOnly)
})

test('global Create menu ticket uses its own new:global draft scope', () => {
  const globalScope = taskCreateDraftScope({})
  assert.equal(globalScope, 'new:global')
  assert.notEqual(globalScope, taskCreateDraftScope({ projectId: 'proj-a' }))
  assert.notEqual(globalScope, taskCreateDraftScope({ projectId: 'proj-a', boardId: 'board-1' }))
})

const draft: TaskDraft = {
  assignee: null, columnId: null, detail: 'Steps to repeat', due: '', fieldValues: {},
  labelIds: [], typeId: null, parentTaskId: null, pendingAttachmentIds: ['image'],
  priority: 'medium', purpose: 'Checkout', title: 'Payment failed',
}
const choices = { labelIds: ['refund'], typeId: 'bug', parentTaskId: 'payments' }

test('typing while restoring the board keeps its choices recoverable but never submits them elsewhere', () => {
  const saved = patchTicketDraft(draft, choices, 'board-a')
  const typed = patchTicketDraft(saved, { title: 'Payment declined' }, null)
  const words = { ...draft, title: typed.title }
  assert.deepEqual(draftForTicketBoard(typed, null), { ...words, choicesBoardId: undefined })
  assert.deepEqual(draftForTicketBoard(typed, 'board-a'), { ...words, ...choices, choicesBoardId: 'board-a' })
  assert.deepEqual(draftForTicketBoard(typed, 'board-b'), { ...words, choicesBoardId: undefined })
  const changed = patchTicketDraft(typed, { labelIds: ['review'] }, 'board-b')
  assert.deepEqual(changed, { ...words, labelIds: ['review'], choicesBoardId: 'board-b' })
})

test('only a fixed draft slot can restore old choices without a board identifier', () => {
  const legacy = { ...draft, ...choices }
  assert.equal(draftForTicketBoard(legacy, undefined), legacy)
  assert.deepEqual(draftForTicketBoard(legacy, 'board-a'), { ...draft, choicesBoardId: undefined })
  assert.deepEqual(patchTicketDraft(legacy, { labelIds: [] }, undefined), { ...legacy, labelIds: [] })
})

test('epic sub-ticket and external source keep their dedicated draft scopes', () => {
  assert.equal(
    taskCreateDraftScope({ projectId: 'proj-a', boardId: 'board-1', parentTaskId: 'epic-42' }),
    'new-in:epic-42',
  )
  assert.equal(
    taskCreateDraftScope({
      projectId: 'proj-a',
      boardId: 'board-1',
      parentTaskId: 'epic-42',
      sourceDraftScope: 'from-conversation:conv-7',
    }),
    'from-conversation:conv-7',
  )
})
