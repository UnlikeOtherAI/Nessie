import assert from 'node:assert/strict'
import test from 'node:test'
import { QueryClient } from '@tanstack/react-query'
import { WsServerMessageSchema, type TaskActivityEvent } from '@nessie/schemas'
import { invalidateTaskActivity } from '../src/facades/tasks/activity-realtime.js'
import { taskKeys } from '../src/facades/tasks/keys.js'

const taskId = '80000000-0000-4000-8000-000000000001'
const projectId = '80000000-0000-4000-8000-000000000002'
const otherTask = '80000000-0000-4000-8000-000000000003'

/** The frame as the socket parses it, so the test holds the wire schema and the handler together. */
const frame = (changes?: string[]): TaskActivityEvent => {
  const message = WsServerMessageSchema.parse({ type: 'event', event: 'task.activity', ts: new Date().toISOString(),
    data: { taskId, projectId, ...(changes ? { changes } : {}) } })
  assert.ok(message.type === 'event' && message.event === 'task.activity')
  return message.data
}

const keys = () => ({
  comments: taskKeys.comments(taskId),
  attachments: taskKeys.attachments(taskId),
  checklist: taskKeys.checklist(taskId),
  evals: taskKeys.evals(taskId),
  parentEpic: taskKeys.epicTickets(otherTask),
  listed: taskKeys.listed(taskId),
  aggregate: taskKeys.forProject(),
  documents: taskKeys.documents(taskId),
  documentLinks: taskKeys.documentLinks(taskId),
  epicTickets: taskKeys.epicTickets(taskId),
  presented: taskKeys.presented(taskId),
  projectBoard: taskKeys.boardCards(projectId, 'board'),
  projectList: taskKeys.forProject(projectId),
  dependencies: taskKeys.dependencies(taskId),
  otherDependencies: taskKeys.dependencies(otherTask),
  otherTicket: taskKeys.comments(otherTask),
  otherProject: taskKeys.forProject('80000000-0000-4000-8000-000000000009'),
})

/** Seed every read, apply one frame, and name what it invalidated. */
const invalidatedBy = (event: TaskActivityEvent): string[] => {
  const client = new QueryClient()
  const all = keys()
  for (const key of Object.values(all)) client.setQueryData(key, { fixture: true })
  invalidateTaskActivity(client, event)
  const names = Object.entries(all)
    .filter(([, key]) => client.getQueryState(key)?.isInvalidated)
    .map(([name]) => name)
  client.clear()
  return names.sort()
}

test('a comment refreshes that ticket\'s comments and the cards that count them, and nothing of another ticket', () => {
  assert.deepEqual(invalidatedBy(frame(['comments'])),
    ['comments', 'presented', 'projectBoard', 'projectList'])
})

test('a file refreshes the ticket\'s files and the cards that count them', () => {
  assert.deepEqual(invalidatedBy(frame(['files'])),
    ['attachments', 'presented', 'projectBoard', 'projectList'])
})

test('a checklist step or a linked document leaves the project\'s lists alone', () => {
  assert.deepEqual(invalidatedBy(frame(['checklist'])), ['checklist'])
  assert.deepEqual(invalidatedBy(frame(['documents'])), ['documentLinks', 'documents'])
})

test('epic grouping refreshes the epic\'s tickets and the lists that show the tree', () => {
  assert.deepEqual(invalidatedBy(frame(['grouping'])), ['epicTickets', 'presented', 'projectBoard', 'projectList'])
})

test('a frame that names no part, from a writer on the previous build, refreshes every read of the ticket', () => {
  assert.deepEqual(invalidatedBy(frame()), [
    'aggregate', 'attachments', 'checklist', 'comments', 'dependencies', 'documentLinks', 'documents', 'epicTickets',
    'evals', 'listed', 'otherDependencies', 'parentEpic', 'presented', 'projectBoard', 'projectList',
  ])
})

test('an eval refreshes the ticket and its progress in lists, boards and parent epics', () => {
  assert.deepEqual(invalidatedBy(frame(['evals'])), [
    'aggregate', 'epicTickets', 'evals', 'listed', 'parentEpic', 'presented', 'projectBoard', 'projectList',
  ])
})

test('a dependency refreshes both tickets\' lists and the cards that count what is waited for', () => {
  assert.deepEqual(invalidatedBy(frame(['dependencies'])),
    ['dependencies', 'otherDependencies', 'presented', 'projectBoard', 'projectList'])
})

test('several parts refresh the union of their reads', () => {
  assert.deepEqual(invalidatedBy(frame(['comments', 'files'])), [
    'attachments', 'comments', 'presented', 'projectBoard', 'projectList',
  ])
})

test('a comment refreshes just the open timeline for its own ticket', () => {
  const client = new QueryClient()
  const timeline = (id: string) => [...taskKeys.history(id), 'timeline']
  client.setQueryData(timeline(taskId), {})
  client.setQueryData(timeline(otherTask), {})
  invalidateTaskActivity(client, frame(['comments']))
  assert.ok(client.getQueryState(timeline(taskId))?.isInvalidated)
  assert.equal(client.getQueryState(timeline(otherTask))?.isInvalidated, false)
  client.clear()
})
