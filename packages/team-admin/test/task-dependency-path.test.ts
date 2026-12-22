import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { dependencyPath, refuseUnreadableDependencies } from '../src/index.js'

const edges = (...pairs: string[]) => pairs.map((pair) => {
  const [task_id, depends_on_task_id] = pair.split('>') as [string, string]
  return { task_id, depends_on_task_id }
})

test('the path is the shortest chain, both ends included', () => {
  assert.deepEqual(dependencyPath(edges('a>b'), 'a', 'b'), ['a', 'b'])
  assert.deepEqual(dependencyPath(edges('a>b', 'b>c', 'c>d', 'a>x', 'x>d'), 'a', 'd'), ['a', 'x', 'd'])
})

test('no chain is no circle, whatever else the ticket waits for', () => {
  assert.equal(dependencyPath([], 'a', 'b'), null)
  assert.equal(dependencyPath(edges('b>a'), 'a', 'b'), null)
  // Two ways to one ticket is a diamond, not a circle.
  assert.equal(dependencyPath(edges('a>b', 'a>c', 'b>d', 'c>d'), 'a', 'z'), null)
})

test('a circle already in the data still ends the walk', () => {
  assert.equal(dependencyPath(edges('a>b', 'b>a'), 'a', 'z'), null)
})

test('a new ticket names only tickets its door can read', async () => {
  const [mine, theirs] = [randomUUID(), randomUUID()]
  const readable = async (id: string) => id === mine
  assert.equal(await refuseUnreadableDependencies([], undefined), null)
  assert.equal(await refuseUnreadableDependencies([mine], readable), null)
  assert.deepEqual(await refuseUnreadableDependencies([mine, theirs], readable),
    { error: 'DEPENDENCY_NOT_FOUND', dependsOnTaskId: theirs })
  // A door that cannot say what its caller reads names nothing.
  assert.deepEqual(await refuseUnreadableDependencies([mine], undefined),
    { error: 'DEPENDENCY_NOT_FOUND', dependsOnTaskId: mine })
  assert.deepEqual(await refuseUnreadableDependencies(['ERP-42'], async () => true),
    { error: 'DEPENDENCY_NOT_FOUND', dependsOnTaskId: 'ERP-42' })
})
