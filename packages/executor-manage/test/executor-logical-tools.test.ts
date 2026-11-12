import assert from 'node:assert/strict'
import test from 'node:test'

import { IMPLEMENTED_EXECUTOR_OPERATION_KEYS } from '@nessie/schemas'

import {
  executorLogicalToolDefinitions,
  executorLogicalToolId,
} from '../src/executor-logical-tools.js'

test('logical executor tools expose the operations supported by Nessie', () => {
  const tools = executorLogicalToolDefinitions()
  const offeredOperations = tools.map((tool) => tool.key)

  assert.deepEqual(offeredOperations, IMPLEMENTED_EXECUTOR_OPERATION_KEYS.filter((key) => key !== 'imessage.send'))
  assert.equal(new Set(offeredOperations).size, offeredOperations.length)
  assert.equal(executorLogicalToolId('file.read'), 'executor.file.read')
  assert.equal(executorLogicalToolId('command.run'), 'executor.command.run')
  assert.equal(executorLogicalToolId('browser.act'), 'executor.browser.act')
  assert.equal(executorLogicalToolId('browser.connected.act'), 'executor.browser.connected.act')
  assert.equal(executorLogicalToolId('workspace.review'), 'executor.workspace.review')
  assert.deepEqual(
    tools
      .filter((tool) => tool.key.startsWith('browser.connected.'))
      .map((tool) => tool.label),
    ['Open connected browser', 'Observe connected browser', 'Act in connected browser'],
  )
  const unavailableOperations = [
    // Runtime support alone does not grant the server's owner-only iMessage authority.
    'imessage.send',
    'coding.attach',
    'coding.prompt',
    'coding.interrupt',
    'coding.close',
  ]
  assert.deepEqual(
    offeredOperations.filter((operation) => unavailableOperations.includes(operation)),
    [],
  )
  assert.ok(tools.every((tool) => tool.label.length > 0 && tool.description.length > 0))
})
