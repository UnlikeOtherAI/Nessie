import assert from 'node:assert/strict'
import test from 'node:test'
import { ToolCatalog } from '@nessie/runtime'
import { createCatalogDispatch } from './catalog-dispatch.js'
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
    isPreparedCall: (name, args, callId) => callId === 'prepared_claimed'
      && name === 'example_change' && args.value === 'reviewed',
  })

  const guessed = await dispatch.prepareTool('example_change', { value: 'reviewed' }, 'prepared_guessed')
  assert.equal(guessed.kind, 'execute')
  if (guessed.kind === 'execute') assert.equal((await guessed.execute()).success, false)
  assert.equal(authorized, 0)
  assert.equal(executed, 0)

  const claimed = await dispatch.prepareTool('example_change', { value: 'reviewed' }, 'prepared_claimed')
  assert.equal(claimed.kind, 'execute')
  if (claimed.kind === 'execute') assert.equal((await claimed.execute()).success, true)
  assert.equal(executed, 1)
  assert.equal(authorized, 2)
})
