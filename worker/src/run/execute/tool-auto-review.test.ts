import assert from 'node:assert/strict'
import test from 'node:test'

import { BUILTIN_TOOL_DEFINITIONS } from '@nessie/runtime'

import { TASK_ID, runLoop } from './tool-authorization.fixture.js'
import {
  autoReviewRule,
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
