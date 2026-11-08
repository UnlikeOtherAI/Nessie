import assert from 'node:assert/strict'
import test from 'node:test'

import { selectExecutorCommandsForCapacity, type ExecutorCapacityCandidate } from '../src/executor-command-capacity.js'

const none = { file: 0, program: 0, coding: 0, browser: 0, mcp: 0 }
let clock = 0
const command = (
  operationKey: string, sessionId: string, personKey: string | null = 'ana',
): ExecutorCapacityCandidate => {
  clock += 1
  return { commandId: `c${String(clock).padStart(3, '0')}`, createdAt: new Date(clock * 1_000), operationKey, sessionId, personKey }
}

test('each command takes a slot of its own kind and never more than the poll said is free', () => {
  const candidates = [
    command('command.run', 's1'), command('command.run', 's1'), command('file.read', 's1'),
    command('browser.open', 's1'), command('mcp.call', 's1'),
  ]
  const chosen = selectExecutorCommandsForCapacity(candidates, { ...none, program: 1, file: 4 })
  assert.deepEqual(chosen.map((entry) => entry.operationKey), ['command.run', 'file.read'])
})

test('a stop needs no slot and always goes', () => {
  const stop = command('sandbox.stop', 's1')
  assert.deepEqual(selectExecutorCommandsForCapacity([command('file.read', 's1'), stop], none), [stop])
})

test('people take turns before sessions, and creation order only breaks a tie', () => {
  const busy = [command('file.read', 'a1', 'ana'), command('file.read', 'a1', 'ana'), command('file.read', 'a2', 'ana')]
  const other = command('file.read', 'b1', 'ben')
  const chosen = selectExecutorCommandsForCapacity([...busy, other], { ...none, file: 2 })
  assert.deepEqual(chosen.map((entry) => entry.commandId), [busy[0]!.commandId, other.commandId])
  // Within one person, a second session goes before the first session's second command.
  const sessions = selectExecutorCommandsForCapacity(busy, { ...none, file: 2 })
  assert.deepEqual(sessions.map((entry) => entry.commandId), [busy[0]!.commandId, busy[2]!.commandId])
})

test('what the computer already holds counts toward a person\'s share', () => {
  const ana = command('file.read', 'a1', 'ana')
  const ben = command('file.read', 'b1', 'ben')
  const chosen = selectExecutorCommandsForCapacity([ana, ben], { ...none, file: 1 },
    [{ personKey: 'ana', sessionId: 'a1' }])
  assert.deepEqual(chosen, [ben])
})

test('a run no person started is its own share, and one answer carries at most the maximum', () => {
  const unattended = [command('file.read', 'u1', null), command('file.read', 'u2', null)]
  assert.equal(selectExecutorCommandsForCapacity(unattended, { ...none, file: 2 }).length, 2)
  const many = Array.from({ length: 10 }, () => command('sandbox.stop', 's1'))
  assert.equal(selectExecutorCommandsForCapacity(many, none, [], 4).length, 4)
})
