import assert from 'node:assert/strict'
import test from 'node:test'

import { prepareEditedAgentTodoSteps } from '../src/agent-todo-records.js'

const check = { title: 'Verify', instructions: 'Read the result.' }
const held = { ...check, key: 'verify' }

test('a repeated instruction never consumes an explicitly retained step, in either order', () => {
  const additional = { ...check, key: 'verify-2' }
  assert.deepEqual(prepareEditedAgentTodoSteps([held], [held, check]), [held, additional])
  assert.deepEqual(prepareEditedAgentTodoSteps([held], [check, held]), [additional, held])
  const renamed = { ...held, title: 'Verify again' }
  assert.deepEqual(prepareEditedAgentTodoSteps([held], [check, renamed]), [additional, renamed])
})

test('keyless copies use each unclaimed key once and explicit duplicates are still refused', () => {
  const second = { ...check, key: 'confirm-on-release' }
  const existing = [held, second]
  assert.deepEqual(prepareEditedAgentTodoSteps(existing, [check, held, check]), [
    second, held, { ...check, key: 'verify-2' },
  ])
  assert.throws(() => prepareEditedAgentTodoSteps(existing, [held, held]), /duplicate to-do step key/)
})
