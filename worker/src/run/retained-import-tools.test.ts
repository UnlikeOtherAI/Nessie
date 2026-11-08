import assert from 'node:assert/strict'
import test from 'node:test'
import { agentHoldsExplicitBuiltin, BUILTIN_TOOL_DEFINITIONS } from '@nessie/runtime'
import { RETAINED_IMPORT_TOOL_OPERATIONS } from '@nessie/schemas'
import { authorizeToolCall, resolveAgentTools } from './tool-policy.js'
import { executorManagementTool } from './pa-tools/executor-dispatch.js'
import type { BuiltinToolRuntimeContext } from './tool-types.js'

const org = '11111111-1111-4111-8111-111111111111'
const names = new Set(RETAINED_IMPORT_TOOL_OPERATIONS.map(o => o.name))

test('internal retained registration is explicit for the PA and private delegated agents', () => {
  for (const name of names) {
    const definition = BUILTIN_TOOL_DEFINITIONS.find(tool => tool.id === name)
    assert.ok(definition?.requiresExplicitGrant && definition.requiresPersonalAssistantGrant)
    for (const agentKind of ['personal_assistant', 'shared'] as const) {
      const options = { liveRequester: true, identityToolIds: names }
      assert.equal(agentHoldsExplicitBuiltin({ agentKind, toolPolicy: {} }, name), false)
      assert.equal(agentHoldsExplicitBuiltin({ agentKind, toolPolicy: { [name]: true } }, name), true)
      assert.equal(agentHoldsExplicitBuiltin({ agentKind, toolPolicy: { [name]: false } }, name), false)
      assert.equal(authorizeToolCall(name, names, BUILTIN_TOOL_DEFINITIONS,
        {}, null, agentKind, options).allowed, false)
      assert.equal(authorizeToolCall(name, names, BUILTIN_TOOL_DEFINITIONS,
        { [name]: true }, null, agentKind, options).allowed, true)
      assert.equal(resolveAgentTools(names, BUILTIN_TOOL_DEFINITIONS,
        {}, null, agentKind, options).allowedIds.has(name), false)
    }
  }
})

test('registered internal dispatch re-reads actual grants before any actor derivation or canonical call', async () => {
  let reads = 0
  let policy: Record<string, boolean> = {}
  const context = { agentId: 'agent', actorContext: { tenant: { organizationId: org } }, prisma: {
    agent: { findUnique: async () => { reads++; return { organizationId: org, toolPolicy: policy } } },
  } } as unknown as BuiltinToolRuntimeContext
  for (const name of names) {
    const thunk = executorManagementTool(name, {}, context)
    assert.ok(thunk)
    await assert.rejects(thunk, /RETAINED_TOOL_NOT_GRANTED/)
  }
  const name = 'retained_import_grant_revoke'
  const thunk = executorManagementTool(name, { grantId: org }, context)!
  policy = { [name]: true }
  // Even an explicit tool grant cannot manufacture a requesting-human surface.
  await assert.rejects(thunk)
  policy = {}
  await assert.rejects(thunk, /RETAINED_TOOL_NOT_GRANTED/)
  assert.equal(reads, names.size + 2)
  assert.equal(executorManagementTool('approveRetainedIssuerEnrollment', {}, context), null)
})
