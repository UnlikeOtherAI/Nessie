import assert from 'node:assert/strict'
import test from 'node:test'

import { finalTurn, runLoop, toolCallTurn } from './tool-authorization.fixture.js'
import type { ThinkingRecorder } from './thinking-recorder.js'
import {
  approvalRule,
  delegatedDeniedOutput,
  denyRule,
} from './tool-authorization.assertions.js'

// --- delegated paths: the model calls delegate; the sub-agent then calls the
// nested tool, whose authorization context is rebuilt for the nested name ---

test('delegated builtin: a policy deny intercepts the nested call before dispatch', async () => {
  const harness = await runLoop({
    rules: [denyRule('kb_search')],
    subAgentTurns: [
      toolCallTurn('kb_search', { query: 'secret' }),
      finalTurn('sub-agent answer'),
    ],
    toolArgs: { task: 'look something up' },
    toolName: 'delegate',
  })
  const parsed = delegatedDeniedOutput(harness, 'kb_search')
  assert.equal(parsed['reason'], 'explicit_policy_deny')
  // The nested context must be the builtin's own name, not `delegate`.
  assert.ok(harness.fake.ruleLog.includes('kb_search'))
})

test('delegated builtin: an approval-required allow intercepts the nested call', async () => {
  const harness = await runLoop({
    rules: [approvalRule('kb_search')],
    subAgentTurns: [
      toolCallTurn('kb_search', { query: 'secret' }),
      finalTurn('sub-agent answer'),
    ],
    toolArgs: { task: 'look something up' },
    toolName: 'delegate',
  })
  const parsed = delegatedDeniedOutput(harness, 'kb_search')
  assert.equal(parsed['reason'], 'approval_required')
})

test('delegated MCP: a policy deny intercepts the nested call before dispatch', async () => {
  const harness = await runLoop({
    mcpTools: {
      mcp_fetch: { inputSummary: 'fetch', output: 'fetched', success: true },
    },
    rules: [denyRule('mcp_fetch')],
    subAgentTurns: [
      toolCallTurn('mcp_fetch', { url: 'https://example.com' }),
      finalTurn('sub-agent answer'),
    ],
    toolArgs: { task: 'fetch a page' },
    toolName: 'delegate',
  })
  assert.deepEqual(harness.dispatchedMcp, [])
  const parsed = delegatedDeniedOutput(harness, 'mcp_fetch')
  assert.equal(parsed['reason'], 'explicit_policy_deny')
})

test('delegated MCP: an approval-required allow intercepts the nested call', async () => {
  const harness = await runLoop({
    mcpTools: {
      mcp_fetch: { inputSummary: 'fetch', output: 'fetched', success: true },
    },
    rules: [approvalRule('mcp_fetch')],
    subAgentTurns: [
      toolCallTurn('mcp_fetch', { url: 'https://example.com' }),
      finalTurn('sub-agent answer'),
    ],
    toolArgs: { task: 'fetch a page' },
    toolName: 'delegate',
  })
  assert.deepEqual(harness.dispatchedMcp, [])
  const parsed = delegatedDeniedOutput(harness, 'mcp_fetch')
  assert.equal(parsed['reason'], 'approval_required')
})

// The thought log's line for a call names the ToolCall it became, which is how
// the thought-process dialog finds that call's screenshots.
test('a call\'s thought-log line is linked to the ToolCall it was recorded as', async () => {
  const builtin = await runLoop({ allowBuiltinExec: true, toolName: 'kb_search' })
  assert.deepEqual(builtin.linkedToolLines.filter(([id]) => id === 'call-1'),
    [['call-1', 'recorded-tool-call']])

  const executor = await runLoop({
    executorTools: {
      'executor_browser_open': {
        inputSummary: 'call',
        output: '{"success":true}',
        success: true,
        toolCallRecordId: 'executor-tool-call',
      },
    },
    toolArgs: { server: 'kelpie', tool: 'screenshot' },
    toolName: 'executor_browser_open',
  })
  assert.deepEqual(executor.linkedToolLines.filter(([id]) => id === 'call-1'),
    [['call-1', 'executor-tool-call']])
})

test('the thought process says what each step does: catalog steps, connector calls and a sub-agent\'s calls', async () => {
  const lines: string[] = []
  const thinkingRecorder: ThinkingRecorder = {
    appendMessage: async () => 1n,
    appendReasoning: async () => undefined,
    appendStatus: async () => undefined,
    appendToolLine: async (_toolName, _callId, line) => { lines.push(line ?? '(no line)') },
    close: async () => undefined,
    linkToolCall: async () => undefined,
    publishMessage: async () => undefined,
    replaceToolLine: async () => undefined,
  }
  const mcpTools = { create_issue: { inputSummary: 'create', output: 'created', success: true } }
  await runLoop({ mcpTools, thinkingRecorder, toolArgs: { title: 'private-canary' }, toolName: 'create_issue' })
  assert.deepEqual(lines, ['Loading Connected apps tools.', 'Using Test connector: create issue.'])

  lines.length = 0
  await runLoop({
    mcpTools,
    subAgentTurns: [toolCallTurn('create_issue', { title: 'private-canary' }), finalTurn('sub-agent answer')],
    thinkingRecorder,
    toolArgs: { task: 'file the private-canary issue' },
    toolName: 'delegate',
  })
  assert.deepEqual(lines, [
    'Loading Agents & delegation tools.',
    'Using Delegate to Sub-agent.',
    // The sub-agent's own steps, read the same way.
    'Loading Connected apps tools.',
    'Using Test connector: create issue.',
  ])
  assert.doesNotMatch(lines.join('\n'), /private-canary|create_issue/, 'no argument or raw id reaches a line')
})
