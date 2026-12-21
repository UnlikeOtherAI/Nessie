import assert from 'node:assert/strict'
import test from 'node:test'

import { AGENT_ID, RUN_ID, runLoop } from './tool-authorization.fixture.js'
import { approvalRule, deniedOutput, denyRule, suspendedApproval } from './tool-authorization.assertions.js'

test('restricted runs never publish tool input summaries', async () => {
  const privateCanary = 'private-tool-input-canary'
  const harness = await runLoop({
    restricted: true,
    toolArgs: { query: privateCanary },
    toolName: 'kb_search',
  })

  const toolStart = harness.wsEvents.find((event) => event.event === 'agent.tool.start')
  assert.deepEqual(toolStart?.data, {
    agentId: AGENT_ID,
    restricted: true,
    runId: RUN_ID,
  })
  assert.doesNotMatch(JSON.stringify(harness.wsEvents), new RegExp(privateCanary))
})

// --- main builtin ---

test('main builtin: a policy deny intercepts before dispatch and is audited', async () => {
  const harness = await runLoop({
    rules: [denyRule('kb_search')],
    toolName: 'kb_search',
  })
  const parsed = deniedOutput(harness.result, 'kb_search')
  assert.equal(parsed['reason'], 'explicit_policy_deny')
  assert.equal(parsed['policyRuleId'], 'rule-deny')
  assert.ok(harness.fake.ruleLog.includes('kb_search'))
  assert.ok(harness.fake.auditLog.createCalls > 0)
})

test('main builtin: an approval-required allow suspends before dispatch', async () => {
  const harness = await runLoop({
    rules: [approvalRule('kb_search')],
    toolName: 'kb_search',
  })
  assert.equal(suspendedApproval(harness.result, 'kb_search'), 'approval-1')
  assert.equal(harness.fake.approvalRequests[0]?.['argsHash'] !== undefined, true)
  assert.equal(harness.fake.approvalRequests[0]?.['toolCallId'], 'call-1')
  assert.ok(harness.fake.auditLog.createCalls > 0)
})

test('a to-do-disabled agent is refused when it names todo_start directly', async () => {
  const harness = await runLoop({
    builtinName: 'todo_start',
    resolvedBuiltinToolIds: new Set(['delegate']),
    toolArgs: { todoId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' },
    toolName: 'todo_start',
  })

  assert.ok(harness.result.messages.some((message) =>
    typeof message.content === 'string'
      && message.content.includes('requested operation is not in the active capability catalog')
      && message.content.includes('tool_catalog')
      && message.content.includes('does not indicate that a provider connection or credentials are missing')))
  assert.equal(harness.fake.auditLog.createCalls, 0)
})

// --- main MCP ---

test('main MCP: a policy deny intercepts before dispatch and is audited', async () => {
  const harness = await runLoop({
    mcpTools: {
      mcp_fetch: { inputSummary: 'fetch', output: 'fetched', success: true },
    },
    rules: [denyRule('mcp_fetch')],
    toolName: 'mcp_fetch',
  })
  assert.deepEqual(harness.dispatchedMcp, [])
  const parsed = deniedOutput(harness.result, 'mcp_fetch')
  assert.equal(parsed['reason'], 'explicit_policy_deny')
  assert.ok(harness.fake.auditLog.createCalls > 0)
})

test('main MCP: an approval-required allow suspends before dispatch', async () => {
  const harness = await runLoop({
    mcpTools: {
      mcp_fetch: { inputSummary: 'fetch', output: 'fetched', success: true },
    },
    rules: [approvalRule('mcp_fetch')],
    toolName: 'mcp_fetch',
  })
  assert.deepEqual(harness.dispatchedMcp, [])
  assert.equal(suspendedApproval(harness.result, 'mcp_fetch'), 'approval-1')
})

test('private conversation still blocks a standalone MCP connector', async () => {
  const harness = await runLoop({
    mcpTools: { mcp_publish: { inputSummary: 'publish', output: 'done', success: true } },
    privateConversation: true,
    toolName: 'mcp_publish',
  })
  assert.deepEqual(harness.dispatchedMcp, [])
  assert.equal(deniedOutput(harness.result, 'mcp_publish')['reason'], 'private_conversation_disclosure_required')
})

test('main MCP admits the private author\'s own account without treating names as read authority', async () => {
  const harness = await runLoop({
    mcpTools: { mcp_publish: { inputSummary: 'publish', output: 'done', success: true } },
    privateConversation: true,
    personalMcpOwnerUserId: '99999999-9999-4999-8999-999999999999',
    toolName: 'mcp_publish',
  })
  assert.deepEqual(harness.dispatchedMcp, ['mcp_publish'])
})

test('main MCP refuses a foreign account despite a read-shaped name', async () => {
  const harness = await runLoop({
    mcpTools: { mcp_get_workspace: { inputSummary: 'read', output: 'done', success: true } },
    privateConversation: true,
    personalMcpOwnerUserId: 'foreign-user',
    toolName: 'mcp_get_workspace',
  })
  assert.deepEqual(harness.dispatchedMcp, [])
  assert.equal(deniedOutput(harness.result, 'mcp_get_workspace')['reason'], 'private_conversation_disclosure_required')
})

test('main executor: a policy deny intercepts before dispatch and is audited', async () => {
  const harness = await runLoop({
    executorTools: {
      'executor_file_read': { inputSummary: 'read', output: 'read', success: true },
    },
    rules: [denyRule('executor_file_read')],
    privateConversation: true,
    toolName: 'executor_file_read',
  })
  assert.deepEqual(harness.dispatchedExecutor, [])
  const parsed = deniedOutput(harness.result, 'executor_file_read')
  assert.equal(parsed['reason'], 'explicit_policy_deny')
  assert.ok(harness.fake.auditLog.createCalls > 0)
})

test('main executor: an approval-required allow suspends before dispatch', async () => {
  const harness = await runLoop({
    executorTools: {
      'executor_file_read': { inputSummary: 'read', output: 'read', success: true },
    },
    rules: [approvalRule('executor_file_read')],
    toolName: 'executor_file_read',
  })
  assert.deepEqual(harness.dispatchedExecutor, [])
  assert.equal(suspendedApproval(harness.result, 'executor_file_read'), 'approval-1')
})


test('finance connector writes require current terms before dispatch', async () => {
  const harness = await runLoop({
    mcpTools: { mcp_finance_update: { inputSummary: 'update', output: 'updated', success: true } },
    toolName: 'mcp_finance_update',
  })
  assert.deepEqual(harness.dispatchedMcp, [])
})

test('finance connector writes dispatch through ordinary policy without permanent confinement', async () => {
  const harness = await runLoop({
    acceptedFinanceTerms: true,
    mcpTools: { mcp_finance_update: { inputSummary: 'update', output: 'updated', success: true } },
    toolName: 'mcp_finance_update',
  })
  assert.deepEqual(harness.dispatchedMcp, ['mcp_finance_update'])
})

test('finance connector writes still honor explicit approval rules', async () => {
  const harness = await runLoop({
    acceptedFinanceTerms: true,
    mcpTools: { mcp_finance_update: { inputSummary: 'update', output: 'updated', success: true } },
    rules: [approvalRule('mcp_finance_update')],
    toolName: 'mcp_finance_update',
  })
  assert.deepEqual(harness.dispatchedMcp, [])
  assert.equal(suspendedApproval(harness.result, 'mcp_finance_update'), 'approval-1')
})
