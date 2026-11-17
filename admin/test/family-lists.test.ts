import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import type { BoardColumnRecord, BoardRecord, BoardTaskRecord } from '@nessie/schemas'

import {
  canRemoveList,
  dayFields,
  itemDay,
  itemsLeft,
  itemState,
  listColumns,
  orderFamilyLists,
  photoHelper,
  serverItems,
  settlePending,
  splitItems,
  withoutPending,
  withPending,
  type PendingTicks,
} from '../src/family/lists/list-model'

const column = (id: string, category: BoardColumnRecord['category'], position: number): BoardColumnRecord => ({
  id, boardId: 'b', name: id, iconEmoji: null, systemNameKey: null, category, position, stateBindings: [],
} as BoardColumnRecord)

const board = (id: string, overrides: Partial<BoardRecord> = {}): BoardRecord => ({
  id, projectId: 'p', name: id, systemNameKey: null, iconEmoji: null, isDefault: false, archivedAt: null,
  position: 0, filter: {} as BoardRecord['filter'], managedSourceId: null,
  columns: [column(`${id}-open`, 'todo', 0), column(`${id}-done`, 'done', 1)],
  createdAt: '2026-11-17T10:00:00.000Z',
  ...overrides,
} as BoardRecord)

const task = (id: string, overrides: Partial<BoardTaskRecord> = {}): BoardTaskRecord => ({
  id, title: id, status: 'todo', columnId: 'list-open', position: 0, archivedAt: null, dueDate: null,
  assigneeUserId: null, attachmentCount: 0, detail: null,
  createdAt: '2026-11-17T10:00:00.000Z', updatedAt: '2026-11-17T10:00:00.000Z',
  ...overrides,
} as BoardTaskRecord)

const list = board('list')

test('Shopping and To do come first, found by the starting set, never by name', () => {
  const boards = [
    board('holiday', { name: 'Shopping', position: 0, createdAt: '2026-11-18T09:00:00.000Z' }),
    board('todo', { name: 'Chores', isDefault: true, position: 3, createdAt: '2026-11-17T09:00:00.000Z' }),
    board('shop', { name: 'Nákup', position: 2, createdAt: '2026-11-17T09:00:01.000Z' }),
    board('gifts', { name: 'Gifts', position: 1, createdAt: '2026-11-19T09:00:00.000Z' }),
  ]
  const ordered = orderFamilyLists(boards)
  assert.deepEqual(ordered.map((entry) => [entry.board.id, entry.kind]), [
    ['shop', 'shopping'], ['todo', 'toDo'], ['holiday', 'other'], ['gifts', 'other'],
  ])
})

test('an archived list is not shown, and a board with no age is never Shopping', () => {
  const ordered = orderFamilyLists([
    board('todo', { isDefault: true }),
    board('old', { archivedAt: '2026-11-17T12:00:00.000Z', createdAt: '2026-11-01T00:00:00.000Z' }),
    board('ageless', { createdAt: undefined, position: 5 }),
  ])
  assert.deepEqual(ordered.map((entry) => [entry.board.id, entry.kind]), [['todo', 'toDo'], ['ageless', 'other']])
})

test('only a parent removes a list, and never Shopping or To do', () => {
  const [shopping, toDo, other] = orderFamilyLists([
    board('todo', { isDefault: true }), board('shop'), board('gifts', { createdAt: '2026-11-20T00:00:00.000Z' }),
  ])
  assert.equal(canRemoveList(shopping!, true), false)
  assert.equal(canRemoveList(toDo!, true), false)
  assert.equal(canRemoveList(other!, true), true)
  assert.equal(canRemoveList(other!, false), false)
})

test('a list is its first open column and its first done column', () => {
  const columns = listColumns(board('x', { columns: [
    column('done', 'done', 2), column('doing', 'in_progress', 1), column('first', 'todo', 0),
  ] }))
  assert.equal(columns?.open.id, 'first')
  assert.equal(columns?.ticked.id, 'done')
  assert.equal(listColumns(board('y', { columns: [column('only', 'todo', 0)] })), null)
})

test('an item is ticked in a done column, open elsewhere, and by status when it has no column', () => {
  assert.equal(itemState(task('a', { columnId: 'list-open' }), list), 'open')
  assert.equal(itemState(task('b', { columnId: 'list-done', status: 'done' }), list), 'ticked')
  assert.equal(itemState(task('c', { columnId: null, status: 'done' }), list), 'ticked')
  assert.equal(itemState(task('d', { columnId: null, status: 'todo' }), list), 'open')
})

test('archived and cancelled items are not on the list; what is left is counted', () => {
  const tasks = [
    task('milk'), task('eggs', { columnId: 'list-done', status: 'done' }),
    task('old', { archivedAt: '2026-11-17T11:00:00.000Z' }), task('nope', { status: 'cancelled' }),
    task('bread'),
  ]
  assert.deepEqual(serverItems(tasks, list).map((item) => item.task.id), ['milk', 'eggs', 'bread'])
  assert.equal(itemsLeft(tasks, list), 2)
})

test('open items keep the list order; ticked ones show the latest first', () => {
  const items = serverItems([
    task('b', { position: 2 }), task('a', { position: 1 }),
    task('x', { columnId: 'list-done', status: 'done', updatedAt: '2026-11-17T10:00:00.000Z' }),
    task('y', { columnId: 'list-done', status: 'done', updatedAt: '2026-11-17T12:00:00.000Z' }),
  ], list)
  const split = splitItems(items, new Map())
  assert.deepEqual(split.open.map((item) => item.task.id), ['a', 'b'])
  assert.deepEqual(split.ticked.map((item) => item.task.id), ['y', 'x'])
})

test('a tick shows at once, before the server answers', () => {
  const items = serverItems([task('milk'), task('eggs')], list)
  const pending = withPending(new Map(), 'milk', 'ticked')
  const split = splitItems(items, pending)
  assert.deepEqual(split.open.map((item) => item.task.id), ['eggs'])
  assert.deepEqual(split.ticked.map((item) => item.task.id), ['milk'])
})

test('a refused tick is put back; a newer tap on the same item stands', () => {
  let pending: PendingTicks = withPending(new Map(), 'milk', 'ticked')
  pending = withoutPending(pending, 'milk', 'ticked')
  assert.equal(pending.has('milk'), false, 'the refusal puts it back')
  const items = serverItems([task('milk')], list)
  assert.deepEqual(splitItems(items, pending).open.map((item) => item.task.id), ['milk'])

  let racing: PendingTicks = withPending(new Map(), 'milk', 'ticked')
  racing = withPending(racing, 'milk', 'open')
  racing = withoutPending(racing, 'milk', 'ticked')
  assert.equal(racing.get('milk'), 'open', 'the first tap failing does not undo the second')
})

test('a tap the server agrees with, or whose item is gone, is settled', () => {
  const pending: PendingTicks = new Map([['milk', 'ticked'], ['eggs', 'ticked'], ['gone', 'open']])
  const items = serverItems([
    task('milk', { columnId: 'list-done', status: 'done' }), task('eggs'),
  ], list)
  const settled = settlePending(pending, items)
  assert.deepEqual([...settled], [['eggs', 'ticked']])
  assert.equal(settlePending(settled, items), settled, 'nothing to settle keeps the same map')
})

test('untick brings an item back', () => {
  const items = serverItems([task('milk', { columnId: 'list-done', status: 'done' })], list)
  const split = splitItems(items, withPending(new Map(), 'milk', 'open'))
  assert.deepEqual(split.open.map((item) => item.task.id), ['milk'])
  assert.equal(split.ticked.length, 0)
})

test('an item day: today, tomorrow, overdue, and midnight as a day with no time', () => {
  const now = new Date(2026, 10, 17, 12, 0)
  const today = itemDay(new Date(2026, 10, 17, 0, 0).toISOString(), now)
  assert.equal(today?.relative, 'today')
  assert.equal(today?.time, null)
  assert.equal(today?.overdue, false)
  const tomorrow = itemDay(new Date(2026, 10, 18, 17, 30).toISOString(), now)
  assert.equal(tomorrow?.relative, 'tomorrow')
  assert.equal(tomorrow?.time?.getHours(), 17)
  assert.equal(itemDay(new Date(2026, 10, 17, 9, 0).toISOString(), now)?.overdue, true)
  assert.equal(itemDay(new Date(2026, 10, 14).toISOString(), now)?.relative, null)
  assert.equal(itemDay(new Date(2026, 10, 14).toISOString(), now)?.overdue, true)
  assert.equal(itemDay(null, now), null)
})

test('the sheet shows a day and a time, and no time for a day item', () => {
  assert.deepEqual(dayFields(new Date(2026, 10, 18, 17, 5).toISOString()), { day: '2026-11-18', time: '17:05' })
  assert.deepEqual(dayFields(new Date(2026, 10, 18).toISOString()), { day: '2026-11-18', time: '' })
  assert.deepEqual(dayFields(null), { day: '', time: '' })
})

test('a photo goes to the hired meals-and-shopping helper, otherwise to the person\'s assistant', () => {
  const agentId = '11111111-1111-4111-8111-111111111111'
  assert.deepEqual(photoHelper([
    { key: 'digit', hiredAgentId: '22222222-2222-4222-8222-222222222222' },
    { key: 'basil', hiredAgentId: agentId },
  ]), { kind: 'helper', agentId })
  assert.deepEqual(photoHelper([{ key: 'basil', hiredAgentId: null }]), { kind: 'assistant' })
  assert.deepEqual(photoHelper([]), { kind: 'assistant' })
})

test('English and Czech say the same things, in family words', () => {
  const read = (locale: string) => JSON.parse(readFileSync(
    new URL(`../src/i18n/locales/${locale}/family-lists.json`, import.meta.url), 'utf8')) as Record<string, unknown>
  const keys = (value: unknown, prefix = ''): string[] => typeof value === 'object' && value !== null
    ? Object.entries(value).flatMap(([key, inner]) => keys(inner, `${prefix}${key}.`))
    : [prefix.slice(0, -1).replace(/_(one|few|many|other)$/, '')]
  const english = read('en-GB')
  const czech = read('cs')
  assert.deepEqual([...new Set(keys(czech))].sort(), [...new Set(keys(english))].sort())
  const values = (value: unknown): string[] => typeof value === 'object' && value !== null
    ? Object.values(value).flatMap(values) : [String(value)]
  const words = values(english).join(' ').toLowerCase()
  for (const work of ['board', 'ticket', 'task', 'column', 'project']) {
    assert.equal(words.includes(work), false, `family copy never says "${work}"`)
  }
})
