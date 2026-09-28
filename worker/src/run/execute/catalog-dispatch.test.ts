import assert from 'node:assert/strict'
import test from 'node:test'
import { ToolCatalog } from '@nessie/runtime'
import { createCatalogDispatch } from './catalog-dispatch.js'
import { isClaimedPreparedCall } from './prepared-card-call.js'
import type { ToolActorContext } from './tool-authorization.js'

test('a guessed prepared prefix cannot bypass catalog activation; the claimed call can', async () => {
  const catalog = new ToolCatalog([{
    capabilityId: 'example', capabilityLabel: 'Example', capabilityBrief: 'Example actions.',
    summary: 'Change the example.',
    descriptor: { toolName: 'example_change', description: 'Change the example.',
      inputSchema: { type: 'object', properties: { value: { type: 'string' } } } },
  }])
  let authorized = 0
  let executed = 0
  const claimed = { cardId: 'card-1', call: {
    toolCallId: 'prepared_claimed', toolName: 'example_change',
    arguments: { value: 'reviewed', nested: { first: 1, second: 2 } },
  } }
  const dispatch = createCatalogDispatch({
    authorize: async () => {
      authorized += 1
      return { decision: 'allow' as const, toolActorContext: {} as ToolActorContext }
    },
    catalog,
    canonical: (name, args) => ({ name, args }),
    dispatchArgs: (_name, args) => args,
    executeAuthorized: async () => {
      executed += 1
      return { inputSummary: '', output: 'changed', success: true }
    },
    normalizeToolName: (name) => name,
    isPreparedCall: (name, args, callId) => isClaimedPreparedCall(claimed, name, args, callId),
  })

  const args = { nested: { second: 2, first: 1 }, value: 'reviewed' }
  const guessed = await dispatch.prepareTool('example_change', args, 'prepared_guessed')
  assert.equal(guessed.kind, 'execute')
  if (guessed.kind === 'execute') assert.equal((await guessed.execute()).success, false)
  assert.equal(authorized, 0)
  assert.equal(executed, 0)

  const prepared = await dispatch.prepareTool('example_change', args, 'prepared_claimed')
  assert.equal(prepared.kind, 'execute')
  if (prepared.kind === 'execute') assert.equal((await prepared.execute()).success, true)
  assert.equal(executed, 1)
  assert.equal(authorized, 2)
})
