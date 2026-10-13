import assert from 'node:assert/strict'
import test from 'node:test'
import { canMoveToBoardColumn, kanbanTargetColumn }
  from '../src/components/features/projects/kanban/managed-board-moves.js'
import { resolveTicketBoardId } from '../src/facades/boards/ticket-destination.js'

const task = { externalLink: { sourceId: 'source', validStateIds: ['release-one', 'release-two'] } }
const column = { id: 'column', name: 'Released', category: 'done' as const, systemNameKey: null,
  stateBindings: [{ sourceId: 'source', externalStateId: 'release-one' }] }

test('same-category release states stay distinct while foreign, retired and ambiguous targets are refused', () => {
  assert.equal(canMoveToBoardColumn(task, column, 'source'), true)
  assert.equal(canMoveToBoardColumn(task, { ...column,
    stateBindings: [{ sourceId: 'source', externalStateId: 'release-two' }] }, 'source'), true)
  assert.equal(canMoveToBoardColumn(task, { ...column,
    stateBindings: [{ sourceId: 'source', externalStateId: 'foreign-team' }] }, 'source'), false)
  assert.equal(canMoveToBoardColumn(task, { ...column, sourceStateRetired: true }, 'source'), false)
  assert.equal(canMoveToBoardColumn(task, { ...column,
    stateBindings: [...column.stateBindings, ...column.stateBindings] }, 'source'), false)
  assert.equal(canMoveToBoardColumn({}, column, 'source'), false)
  assert.equal(canMoveToBoardColumn(task, column, 'other-source'), false)
  assert.equal(canMoveToBoardColumn({}, column, null), true)
})

test('nested card and projected epic drop targets resolve to the display column', () => {
  const containers = { first: ['group:first:epic', 'root'], 'group:first:epic': ['child'], second: [] }
  for (const id of ['first', 'group:first:epic', 'child', 'root']) {
    assert.equal(kanbanTargetColumn(id, containers), 'first', id)
  }
  assert.equal(kanbanTargetColumn('second', containers), 'second')
  assert.equal(kanbanTargetColumn('missing', containers), null)
})

test('a remembered managed board cannot become a native ticket destination', () => {
  const boards = [{ id: 'native', isDefault: true }, { id: 'managed', isDefault: false, managedSourceId: 'source' }]
  assert.equal(resolveTicketBoardId({ boardId: 'managed', projectId: 'project' }, 'project', boards), 'native')
  assert.equal(resolveTicketBoardId(null, 'project', [{ ...boards[1]!, isDefault: true }]), null)
})
