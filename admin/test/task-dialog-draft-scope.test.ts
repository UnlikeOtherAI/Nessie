import assert from 'node:assert/strict'
import test from 'node:test'

import { taskCreateDraftScope } from '../src/components/features/projects/kanban/task-dialog-draft'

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
