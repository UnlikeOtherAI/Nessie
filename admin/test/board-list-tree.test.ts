import assert from 'node:assert/strict'
import test from 'node:test'

import type { EpicSummary } from '@nessie/schemas'
import { kanbanDragContainers, kanbanDropSlot, projectKanbanGroups } from '../src/components/features/projects/kanban/kanban-groups.js'

import {
  buildBoardListTree,
  epicIdsWithTickets,
  type BoardListNode,
  type BoardListTicket,
} from '../src/components/features/projects/kanban/board-list-tree.js'

/**
 * The List view's tree (docs/standards/ticket-types-and-epics.md → "The List
 * view"): the board's own order, each epic's tickets under it, context rows
 * for an epic the rows do not hold, archived rows last, and collapse. The
 * drawing — chevrons, indent, the phone layout — is `e2e/board-list`'s.
 */

const TODO = 'c0000000-0000-4000-8000-000000000001'
const DOING = 'c0000000-0000-4000-8000-000000000002'
const DONE = 'c0000000-0000-4000-8000-000000000003'
test('drop slots distinguish column roots from epic children and omit the dragged source', () => {
  const epic = `group:${TODO}:epic`
  const containers = { [TODO]: [epic, 'loose'], [DOING]: [], [epic]: ['first', 'second'] }
  assert.deepEqual(kanbanDropSlot(containers, 'first', { id: epic, after: false }),
    { containerId: TODO, beforeId: epic }, 'above epic detaches into its root slot')
  assert.deepEqual(kanbanDropSlot(containers, 'first', { id: 'loose', after: true }),
    { containerId: TODO, beforeId: null }, 'after the last root appends')
  assert.deepEqual(kanbanDropSlot(containers, 'first', { id: DOING, after: false }),
    { containerId: DOING, beforeId: null }, 'empty column accepts a root ticket')
  assert.deepEqual(kanbanDropSlot(containers, 'first', { id: 'second', after: false }),
    { containerId: epic, beforeId: 'second' }, 'child target stays inside the epic')
  assert.deepEqual(kanbanDropSlot(containers, 'second', { id: 'first', after: true }),
    { containerId: epic, beforeId: null }, 'dragged source cannot be its own insertion anchor')
  assert.equal(kanbanDropSlot(containers, 'first', { id: '__archived', after: false }), null)
  assert.equal(kanbanDropSlot(containers, 'first', { id: 'group:missing:epic', after: false }), null)
})
const columns = [
  { id: DOING, position: 1 },
  { id: TODO, position: 0 },
  { id: DONE, position: 2 },
]

type Ticket = BoardListTicket & { title: string }

const EPIC = { role: 'epic' }
const BUG = { role: 'standard' }

const ticket = (id: string, over: Partial<Ticket> = {}): Ticket => ({
  id,
  title: id,
  columnId: TODO,
  parentTaskId: null,
  archivedAt: null,
  type: null,
  ...over,
})

const summary = (id: string, over: Partial<EpicSummary> = {}): EpicSummary => ({
  id: id as EpicSummary['id'],
  title: `epic ${id}`,
  type: {
    id: 'e0000000-0000-4000-8000-000000000001',
    name: 'Epic',
    systemNameKey: 'epic',
    role: 'epic',
    color: '#8b5cf6',
    icon: 'epic',
  },
  status: 'in_progress',
  archivedAt: null,
  columnId: DOING,
  progress: { total: 2, done: 1 },
  ...over,
})

/** The tree as `id(children…)` strings, context rows marked `~`, archived `!`. */
const shape = (nodes: BoardListNode<Ticket>[]): string[] => nodes.map((entry) => {
  const mark = `${entry.row.kind === 'context' ? '~' : ''}${entry.archived ? '!' : ''}${entry.id}`
  return entry.children.length ? `${mark}(${shape(entry.children).join(' ')})` : mark
})

const build = (tasks: Ticket[], epics: EpicSummary[] = [], options: {
  showArchived?: boolean
  collapsed?: string[]
} = {}) => buildBoardListTree({
  tasks,
  epics,
  columns,
  showArchived: options.showArchived ?? false,
  collapsed: new Set(options.collapsed ?? []),
})

test('rows follow the columns\' positions, then the board read\'s order within a column', () => {
  const tree = build([
    ticket('d1', { columnId: DONE }),
    ticket('p1', { columnId: DOING }),
    ticket('t1'),
    ticket('p2', { columnId: DOING }),
    ticket('t2'),
  ])
  assert.deepEqual(shape(tree.nodes), ['t1', 't2', 'p1', 'p2', 'd1'])
  assert.equal(tree.hasEpicWithTickets, false)
})

test('an epic\'s tickets follow their sibling order, whatever their columns', () => {
  const tree = build([
    ticket('child-done', { columnId: DONE, parentTaskId: 'epic', parentPosition: 2 }),
    ticket('loose', { columnId: DOING }),
    ticket('epic', { columnId: DOING, type: EPIC }),
    ticket('child-todo', { parentTaskId: 'epic', type: BUG, parentPosition: 0 }),
    ticket('child-doing', { columnId: DOING, parentTaskId: 'epic', parentPosition: 1 }),
  ], [summary('epic')])
  assert.deepEqual(shape(tree.nodes), ['loose', 'epic(child-todo child-doing child-done)'])
  const epic = tree.nodes.find((entry) => entry.id === 'epic')
  assert.equal(epic?.epic?.progress.total, 2, 'an epic row carries its summary')
  assert.equal(epic?.expanded, true, 'every epic starts expanded')
  assert.equal(tree.hasEpicWithTickets, true)
  assert.deepEqual(epicIdsWithTickets(tree), ['epic'])
})

test('an epic the rows do not hold is drawn for its tickets, from the read\'s epics', () => {
  // A scrum board's sprint holds the ticket but not its epic.
  const tree = build([
    ticket('sprint-ticket', { columnId: DOING, parentTaskId: 'out-of-sprint' }),
    ticket('other', { columnId: DONE }),
  ], [summary('out-of-sprint', { columnId: TODO })])
  assert.deepEqual(shape(tree.nodes), ['~out-of-sprint(sprint-ticket)', 'other'])
  const context = tree.nodes[0]
  assert.equal(context?.row.kind, 'context')
  assert.equal(context?.epic?.title, 'epic out-of-sprint')
})

test('a context epic sorts by its column, after the rows of that column', () => {
  const tree = build([
    ticket('todo-row'),
    ticket('child', { columnId: DONE, parentTaskId: 'context' }),
  ], [summary('context', { columnId: TODO })])
  assert.deepEqual(shape(tree.nodes), ['todo-row', '~context(child)'])
})

test('a link the read did not resolve leaves the ticket at the top level', () => {
  const tree = build([ticket('orphan', { parentTaskId: 'unknown-epic' })])
  assert.deepEqual(shape(tree.nodes), ['orphan'])
})

test('a filter shows every match; an epic that does not match but holds matches is a context row', () => {
  // The assignee filter kept one ticket of the epic and dropped the epic itself.
  const all = [
    ticket('epic', { columnId: DOING, type: EPIC }),
    ticket('mine', { parentTaskId: 'epic' }),
    ticket('theirs', { parentTaskId: 'epic' }),
  ]
  const matches = all.filter((task) => task.id === 'mine')
  const tree = build(matches, [summary('epic')], { collapsed: [] })
  assert.deepEqual(shape(tree.nodes), ['~epic(mine)'])
  assert.equal(tree.nodes[0]?.expanded, true, 'expanded while filtering')
})

test('archived rows appear only with Show archived, last within their level', () => {
  const tasks = [
    ticket('gone', { archivedAt: '2026-09-28T10:00:00.000Z', columnId: null }),
    ticket('epic', { columnId: DOING, type: EPIC }),
    ticket('child-archived', { archivedAt: '2026-09-28T10:00:00.000Z', columnId: null, parentTaskId: 'epic' }),
    ticket('child', { columnId: DONE, parentTaskId: 'epic' }),
    ticket('live'),
  ]
  assert.deepEqual(shape(build(tasks, [summary('epic')]).nodes), ['live', 'epic(child)'])
  assert.deepEqual(
    shape(build(tasks, [summary('epic')], { showArchived: true }).nodes),
    ['live', 'epic(child !child-archived)', '!gone'],
  )
})

test('an archived epic still heads its live tickets, muted, as a context row', () => {
  const tasks = [
    ticket('epic', { archivedAt: '2026-09-28T10:00:00.000Z', columnId: null, type: EPIC }),
    ticket('child', { parentTaskId: 'epic' }),
  ]
  const tree = build(tasks, [summary('epic', { archivedAt: '2026-09-28T10:00:00.000Z', columnId: null })])
  assert.deepEqual(shape(tree.nodes), ['~!epic(child)'])
  // With archived shown, the epic is a row of its own again.
  assert.deepEqual(shape(build(tasks, [summary('epic')], { showArchived: true }).nodes), ['!epic(child)'])
})

test('cancelled and failed tickets stay hidden until Show archived is enabled, then sort last as archived', () => {
  const tasks = [
    ticket('cancelled', { columnId: null, status: 'cancelled' }),
    ticket('failed', { columnId: null, status: 'failed' }),
    ticket('epic', { columnId: DOING, type: EPIC, status: 'in_progress' }),
    ticket('child-cancelled', { columnId: null, status: 'cancelled', parentTaskId: 'epic' }),
    ticket('child-live', { columnId: DONE, status: 'done', parentTaskId: 'epic' }),
    ticket('cancelled-epic', { columnId: null, status: 'cancelled', type: EPIC }),
    ticket('live-under-cancelled', { columnId: TODO, status: 'inbox', parentTaskId: 'cancelled-epic' }),
    ticket('live', { status: 'inbox' }),
  ]
  const epics = [
    summary('epic', { status: 'in_progress' }),
    summary('cancelled-epic', { columnId: null, status: 'cancelled' }),
  ]
  assert.deepEqual(
    shape(build(tasks, epics).nodes),
    ['live', 'epic(child-live)', '~!cancelled-epic(live-under-cancelled)'],
  )
  assert.deepEqual(
    shape(build(tasks, epics, { showArchived: true }).nodes),
    ['live', 'epic(!child-cancelled child-live)', '!cancelled', '!failed', '!cancelled-epic(live-under-cancelled)'],
  )
})

test('a collapsed epic keeps its tickets in the tree but says they are folded', () => {
  const tree = build([
    ticket('epic', { type: EPIC }),
    ticket('child', { parentTaskId: 'epic' }),
    ticket('other-epic', { columnId: DOING, type: EPIC }),
  ], [summary('epic'), summary('other-epic')], { collapsed: ['epic'] })
  assert.equal(tree.nodes.find((entry) => entry.id === 'epic')?.expanded, false)
  assert.equal(tree.nodes.find((entry) => entry.id === 'other-epic')?.expanded, true)
  assert.deepEqual(epicIdsWithTickets(tree), ['epic'], 'an epic without tickets has nothing to fold')
})

test('an epic is never drawn under another epic', () => {
  // A stale link on an epic cannot nest it: an epic sits at the top level.
  const tree = build([
    ticket('epic-a', { type: EPIC }),
    ticket('epic-b', { parentTaskId: 'epic-a', type: EPIC }),
  ], [summary('epic-a'), summary('epic-b')])
  assert.deepEqual(shape(tree.nodes), ['epic-a', 'epic-b'])
})


test('one epic projects into each child stage, preserving context and archived children', () => {
  const tree = build([
    ticket('one', { parentTaskId: 'epic', parentPosition: 0 }),
    ticket('two', { parentTaskId: 'epic', columnId: DOING, parentPosition: 1 }),
    ticket('archived', { parentTaskId: 'epic', columnId: null, archivedAt: '2026-10-02T00:00:00Z' }),
  ], [summary('epic', { columnId: DONE })], { showArchived: true })
  const todo = projectKanbanGroups(tree.nodes, TODO, '__archived')
  const doing = projectKanbanGroups(tree.nodes, DOING, '__archived')
  const archived = projectKanbanGroups(tree.nodes, null, '__archived')
  assert.equal(todo[0]?.id, doing[0]?.id, 'both headers name the same epic')
  assert.notEqual(todo[0]?.instanceId, doing[0]?.instanceId, 'drop targets have unique identities')
  assert.deepEqual(todo[0]?.children.map((child) => child.id), ['one'])
  assert.deepEqual(doing[0]?.children.map((child) => child.id), ['two'])
  assert.deepEqual(archived[0]?.children.map((child) => child.id), ['archived'])
  assert.deepEqual(projectKanbanGroups(tree.nodes, DONE, '__archived'), [], 'no empty duplicate in the epic own stage')
  const containers = kanbanDragContainers(columns, { [TODO]: todo, [DOING]: doing, __archived: archived })
  assert.equal(containers.__archived, undefined)
  assert.equal(containers[archived[0]!.instanceId], undefined, 'archived child tracks cannot accept a drop')
  assert.deepEqual(containers[todo[0]!.instanceId], ['one'])
})

test('projection order uses the earliest child placement per stage, including collapsed and filtered rows', () => {
  const all = [
    ticket('epic', { columnId: DONE, type: EPIC }),
    ticket('hidden', { parentTaskId: 'epic', parentPosition: 1 }),
    ticket('loose'),
    ticket('child', { parentTaskId: 'epic', parentPosition: 0 }),
    ticket('other-stage-loose', { columnId: DOING }),
    ticket('stage-child', { columnId: DOING, parentTaskId: 'epic', parentPosition: 2 }),
  ]
  const tree = build(all.filter((task) => task.id !== 'hidden'), [summary('epic')], { collapsed: ['epic'] })
  const todo = projectKanbanGroups(tree.nodes, TODO, '__archived', all)
  assert.deepEqual(todo.map((node) => node.id), ['epic', 'loose'])
  assert.equal(todo[0]?.expanded, false)
  assert.deepEqual(todo[0]?.children.map((node) => node.id), ['child'])
  const doing = projectKanbanGroups(tree.nodes, DOING, '__archived', all)
  assert.deepEqual(doing.map((node) => node.id), ['other-stage-loose', 'epic'])
  const reordered = [all[0]!, all[2]!, all[1]!, ...all.slice(3)]
  assert.deepEqual(projectKanbanGroups(tree.nodes, TODO, '__archived', reordered).map((node) => node.id), ['loose', 'epic'])
  assert.deepEqual(projectKanbanGroups(tree.nodes, DOING, '__archived', reordered).map((node) => node.id),
    ['other-stage-loose', 'epic'])
})
