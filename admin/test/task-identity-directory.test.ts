import assert from 'node:assert/strict'
import test from 'node:test'
import { QueryClient } from '@tanstack/react-query'
import { cacheTaskIdentityReferences } from '../src/facades/tasks/identity-reference-cache'
import { taskKeys } from '../src/facades/tasks/keys'

test('live task names update across boards, details and epic pages without changing assignments or saved cards', () => {
  const cache = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } })
  const task = { id: 'task', assigneeUserId: 'person', assigneeAgentId: null, assigneeName: 'Old name',
    ownerUserId: 'person', ownerName: 'Old name', detail: 'Unchanged private task body', status: 'doing' }
  const list = taskKeys.forProject('project')
  const board = taskKeys.forBoard('project', 'board')
  const saved = taskKeys.boardCards('project', 'board')
  const detail = taskKeys.presented('task')
  const epic = taskKeys.epicTickets('epic')
  const comments = taskKeys.comments('task')
  const savedRow = { id: task.id, assigneeUserId: 'person', ownerUserId: 'person' }
  const commentPage = { pages: [{ data: [{ id: 'comment', body: 'History remains unchanged' }] }] }
  cache.setQueryData(list, [task])
  cache.setQueryData(board, { tasks: [task], epics: [{ id: 'epic', title: 'Unchanged epic' }], truncated: false })
  cache.setQueryData(saved, { tasks: [savedRow], epics: [], truncated: false })
  cache.setQueryData(detail, task)
  cache.setQueryData(epic, { pages: [{ data: [task], meta: { hasMore: false } }], pageParams: [null] })
  cache.setQueryData(comments, commentPage)
  cacheTaskIdentityReferences(cache, 'user', 'person', 'Current name')
  for (const key of [list, board, detail, epic]) {
    const value = JSON.stringify(cache.getQueryData(key))
    assert.ok(value.includes('Current name'))
    assert.ok(!value.includes('Old name'))
    assert.equal(cache.getQueryState(key)?.isInvalidated, false)
  }
  assert.deepEqual(cache.getQueryData(saved), { tasks: [savedRow], epics: [], truncated: false })
  assert.deepEqual(cache.getQueryData(comments), commentPage)
  cacheTaskIdentityReferences(cache, 'user', 'person', null)
  assert.deepEqual(cache.getQueryData(detail), { ...task, assigneeName: null, ownerName: null })
  cache.clear()
})

test('agent renames preserve a private worker’s delegated owner identity', () => {
  const cache = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } })
  const rows = [
    { id: 'ordinary', assigneeAgentId: 'agent', assigneeName: 'Old agent' },
    { id: 'delegated', assigneeAgentId: 'agent', assigneeUserId: 'owner',
      assigneeDelegated: true, assigneeName: 'Private worker owner' },
  ]
  cache.setQueryData(taskKeys.forProject('project'), rows)
  cacheTaskIdentityReferences(cache, 'agent', 'agent', 'Current agent')
  assert.deepEqual(cache.getQueryData(taskKeys.forProject('project')), [
    { ...rows[0], assigneeName: 'Current agent' }, rows[1],
  ])
  cache.clear()
})
