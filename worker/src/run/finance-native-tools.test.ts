import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { BUILTIN_TOOL_DEFINITIONS } from '@nessie/runtime'
import { dispatchFinanceNativeTool, FINANCE_NATIVE_TOOL_DESCRIPTORS, runFinanceNativeTool } from './finance-native-tools.js'
import { executeBuiltinTool } from './tools.js'
import type { BuiltinToolRuntimeContext } from './tool-types.js'

test('native dispatch registers only actual read and recovery handlers; effects and external output remain absent', () => {
  assert.deepEqual(FINANCE_NATIVE_TOOL_DESCRIPTORS.map(tool => tool.toolName), ['finance_native_read', 'finance_native_recover'])
  for (const name of ['finance_native_issue', 'finance_native_credit', 'finance_native_send', 'finance_native_payment'])
    assert.equal(dispatchFinanceNativeTool(name, {}, {} as BuiltinToolRuntimeContext), null)
})

test('the conversational catalog withholds native reads until source delivery is qualified', () => {
  const offered = new Set(BUILTIN_TOOL_DEFINITIONS.map(tool => tool.id))
  for (const { toolName } of FINANCE_NATIVE_TOOL_DESCRIPTORS) assert.equal(offered.has(toolName), false)
})

test('unsupported source shapes and serialized authority refuse before adapter or storage access', async () => {
  const noIo = new Proxy({}, { get: () => { throw new Error('No adapter or source I/O permitted') } })
  const invalid = await runFinanceNativeTool('finance_native_read', { kind: 'file' }, noIo as BuiltinToolRuntimeContext)
  assert.equal(invalid.success, false)
  assert.equal(invalid.failureKind, 'invalid_arguments')
  assert.equal(invalid.output.includes('No adapter'), false)
  const unavailable = await runFinanceNativeTool('finance_native_recover', {
    ledgerId: randomUUID(), key: randomUUID(), action: 'invoice.issue',
  }, { actorContext: {} } as BuiltinToolRuntimeContext)
  assert.equal(unavailable.success, false)
  assert.equal(unavailable.output, 'Native Finance is unavailable in this run.')
})

test('the actual builtin dispatcher reaches native refusal when production adapter wiring is absent', async () => {
  const context = {
    actorContext: { actor: { actorType: 'user', actorId: randomUUID() },
      tenant: { organizationId: randomUUID(), teamId: randomUUID() },
      actionContext: { requestId: randomUUID() } },
  } as BuiltinToolRuntimeContext
  const result = await executeBuiltinTool('finance_native_recover', {
    ledgerId: randomUUID(), key: randomUUID(), action: 'invoice.issue',
  }, context)
  assert.equal(result.success, false)
  assert.equal(result.output, 'Native Finance is unavailable in this run.')
})
