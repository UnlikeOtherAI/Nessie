import assert from 'node:assert/strict'
import test from 'node:test'

import { BUILTIN_TOOL_DEFINITIONS } from '@nessie/runtime'

import { TASK_ID, finalTurn, runLoop, toolCallTurn } from './tool-authorization.fixture.js'
import {
  approvalRule,
  autoReviewRule,
  delegatedDeniedOutput,
  denyRule,
  deniedOutput,
  reviewerInvocations,
  suspendedApproval,
} from './tool-authorization.assertions.js'
import { reviewableToolSurface } from './auto-review.js'

test('auto-review classifies only unsafe builtins, remote MCP calls, and executor actuation', () => {
  const mcpNames = new Set(['mcp_publish'])
  const executorNames = new Set([
    'executor_browser_act',
    'executor_browser_observe',
    'executor_command_run',
    'executor_file_read',
  ])

  for (const builtin of BUILTIN_TOOL_DEFINITIONS) {
    assert.equal(
      reviewableToolSurface(builtin.id, { executorToolNames: executorNames, mcpToolNames: mcpNames }),
      builtin.safe ? null : 'builtin',
      builtin.id,
    )
  }
  assert.equal(reviewableToolSurface('mcp_publish', { executorToolNames: executorNames, mcpToolNames: mcpNames }), 'mcp')
  assert.equal(reviewableToolSurface('tool_catalog', { executorToolNames: executorNames, mcpToolNames: mcpNames }), null)
  assert.equal(reviewableToolSurface('executor_browser_act', { executorToolNames: executorNames, mcpToolNames: mcpNames }), 'executor')
  assert.equal(reviewableToolSurface('executor_command_run', { executorToolNames: executorNames, mcpToolNames: mcpNames }), 'executor')
  assert.equal(reviewableToolSurface('executor_browser_observe', { executorToolNames: executorNames, mcpToolNames: mcpNames }), null)
  assert.equal(reviewableToolSurface('executor_file_read', { executorToolNames: executorNames, mcpToolNames: mcpNames }), null)
})

const browser = 'executor_browser_control'
const browserTools = { [browser]: { inputSummary: 'browser', output: '{}', success: true } }
const navigate = { request: { version: 1, method: 'tab.goto', tabId: 'session_tab', params: { url: 'https://example.test' } } }
const open = { request: { version: 1, method: 'tabs.new', params: { url: 'https://example.test' } } }

test('only read-only proxy requests avoid action review, never a generic local program call', () => {
  const names = { executorToolNames: new Set([browser, 'executor_mcp_call']), mcpToolNames: new Set<string>() }
  for (const method of ['capabilities', 'documentation', 'tabs.list', 'tab.snapshot', 'tab.screenshot']) {
    const request = { version: 1, method, params: {}, ...(method.startsWith('tab.') ? { tabId: 'session_tab' } : {}) }
    assert.equal(reviewableToolSurface(browser, { ...names, args: { request } }), null, method)
  }
  const actions = [
    ['tab.click', { ref: 'ref_1' }], ['tab.type', { ref: 'ref_1', text: 'hello' }],
    ['page.press', { key: 'Enter' }], ['page.scroll', { deltaX: 0, deltaY: 100 }], ['future', {}],
  ] as const
  for (const args of [open, navigate, {}, ...actions.map(
    ([method, params]) => ({ request: { version: 1, method, tabId: 'session_tab', params } }),
  )]) {
    assert.equal(reviewableToolSurface(browser, { ...names, args }), 'executor')
  }
  assert.equal(reviewableToolSurface('executor_mcp_call', { ...names, args: {
    server: 'local', tool: 'publish', arguments: {},
  } }), 'executor')
})

for (const [native, args] of [['executor_browser_open', open], ['executor_browser_act', navigate]] as const) {
  test(`${native} and the browser proxy enforce the stricter policy in both directions`, async () => {
    for (const [denied, gated] of [[native, browser], [browser, native]] as const) {
      const harness = await runLoop({ executorTools: browserTools, toolName: browser, toolArgs: args,
        rules: [approvalRule(gated), denyRule(denied)] })
      assert.deepEqual(harness.dispatchedExecutor, [])
      assert.equal(deniedOutput(harness.result, browser).reason, 'explicit_policy_deny')
      assert.ok(harness.fake.ruleLog.includes(native))
    }
    const approval = await runLoop({ executorTools: browserTools, toolName: browser, toolArgs: args,
      rules: [approvalRule(native)] })
    assert.equal(suspendedApproval(approval.result, browser), 'approval-1')
    assert.deepEqual(approval.dispatchedExecutor, [])
  })

  test(`a plain proxy allow cannot erase automated review on ${native}`, async () => {
    const harness = await runLoop({ executorTools: browserTools, toolName: browser, toolArgs: args,
      rules: [autoReviewRule(native), { ...autoReviewRule(browser), conditions: null }], reviewer: 'deny' })
    assert.deepEqual(harness.dispatchedExecutor, [])
    assert.equal(deniedOutput(harness.result, browser).reason, 'auto_review_denied')
    assert.equal(reviewerInvocations(harness.invocationSink).length, 1)
  })
}

test('a delegated browser action is reviewed as an executor operation and never as remote MCP', async () => {
  const harness = await runLoop({
    executorTools: browserTools, toolName: 'delegate', toolArgs: { task: 'Open the page.' },
    subAgentTurns: [toolCallTurn(browser, navigate), finalTurn()],
    rules: [autoReviewRule(browser)], reviewer: 'deny',
  })
  assert.deepEqual(harness.dispatchedExecutor, [])
  assert.equal(delegatedDeniedOutput(harness, browser).reason, 'auto_review_denied')
  assert.deepEqual(harness.fake.taskEvents.find(event => event.eventType === 'tool.auto_reviewed')?.payload,
    { surface: 'executor', toolName: browser, verdict: 'deny' })
})

for (const reviewer of ['allow', 'deny', 'unavailable'] as const) {
  test(`delegated MCP goes through the metered reviewer when its verdict is ${reviewer}`, async () => {
    const harness = await runLoop({
      toolName: 'delegate', toolArgs: { task: 'Publish the update.' },
      mcpTools: { mcp_publish: { inputSummary: 'publish', output: 'published', success: true } },
      reviewer, rules: [autoReviewRule('mcp_publish')],
      subAgentTurns: [toolCallTurn('mcp_publish', { content: 'Update' }), finalTurn()],
    })
    assert.deepEqual(harness.dispatchedMcp, reviewer === 'allow' ? ['mcp_publish'] : [])
    assert.equal(reviewerInvocations(harness.invocationSink).length, reviewer === 'unavailable' ? 0 : 1)
    assert.deepEqual(harness.fake.taskEvents.find(event => event.eventType === 'tool.auto_reviewed')?.payload,
      { surface: 'mcp', toolName: 'mcp_publish', verdict: reviewer === 'unavailable' ? 'require_approval' : reviewer })
    if (reviewer !== 'allow') assert.equal(delegatedDeniedOutput(harness, 'mcp_publish').reason,
      reviewer === 'deny' ? 'auto_review_denied' : 'approval_required')
    assert.equal(harness.fake.approvalRequests.length, 0)
  })
}

test('auto-review allows a live remote MCP call once and meters one utility invocation', async () => {
  const harness = await runLoop({
    mcpTools: {
      mcp_publish: { inputSummary: 'publish', output: 'published', success: true },
    },
    reviewer: 'allow',
    rules: [autoReviewRule('mcp_publish')],
    toolArgs: { content: 'pošlete to prosím, je to fakt důležitý!' },
    toolName: 'mcp_publish',
  })

  assert.deepEqual(harness.dispatchedMcp, ['mcp_publish'])
  assert.equal(reviewerInvocations(harness.invocationSink).length, 1)
  assert.equal(harness.fake.approvalRequests.length, 0)
  assert.deepEqual(harness.fake.taskEvents, [{
    eventType: 'tool.auto_reviewed',
    payload: { surface: 'mcp', toolName: 'mcp_publish', verdict: 'allow' },
    taskId: TASK_ID,
  }])
  assert.ok(harness.fake.auditLog.entries.some((entry) => (
    (entry['metadata'] as { autoReview?: { verdict?: string } })?.autoReview?.verdict === 'allow'
  )))
})

test('auto-review denies a real MCP call without dispatching it', async () => {
  const harness = await runLoop({
    mcpTools: {
      mcp_publish: { inputSummary: 'publish', output: 'published', success: true },
    },
    reviewer: 'deny',
    rules: [autoReviewRule('mcp_publish')],
    toolName: 'mcp_publish',
  })

  assert.deepEqual(harness.dispatchedMcp, [])
  assert.equal(deniedOutput(harness.result, 'mcp_publish')['reason'], 'auto_review_denied')
  assert.equal(reviewerInvocations(harness.invocationSink).length, 1)
  assert.equal(harness.fake.approvalRequests.length, 0)
})

for (const [reviewer, expectedReason] of [
  ['unavailable', 'The automated reviewer was unavailable, so a human must decide.'],
  ['unparseable', 'The automated reviewer could not produce a reliable decision.'],
] as const) {
  test(`auto-review ${reviewer} fails closed to an approval`, async () => {
    const harness = await runLoop({
      mcpTools: {
        mcp_publish: { inputSummary: 'publish', output: 'published', success: true },
      },
      reviewer,
      rules: [autoReviewRule('mcp_publish')],
      toolName: 'mcp_publish',
    })

    assert.deepEqual(harness.dispatchedMcp, [])
    assert.equal(suspendedApproval(harness.result, 'mcp_publish'), 'approval-1')
    assert.equal(
      harness.fake.approvalRequests[0]?.['reason'],
      expectedReason,
    )
    assert.deepEqual(harness.result.pendingApproval?.notice, {
      version: 1, key: reviewer === 'unavailable' ? 'approval_review_unavailable' : 'approval_review_unreliable',
      partial: false, toolName: 'mcp_publish',
    })
  })
}
