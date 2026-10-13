import assert from 'node:assert/strict'
import test from 'node:test'

import type { ExecutorToolset } from '../executor-toolset.js'
import type { ThinkingRecorder } from './thinking-recorder.js'
import { effectKey, runLoop, RUN_ID } from './tool-authorization.fixture.js'
import { toolMessage } from './tool-authorization.assertions.js'

for (const toolName of ['terminal_session_start', 'terminal_session_write', 'coding_session_close']) {
  test(`private conversation does not veto authorized executor tool ${toolName}`, async () => {
    const harness = await runLoop({
      executorTools: { [toolName]: { inputSummary: 'authorized machine call', output: 'done', success: true } },
      privateConversation: true,
      toolName,
    })
    assert.deepEqual(harness.dispatchedExecutor, [toolName])
    assert.equal(harness.fake.approvalRequests.length, 0)
  })
}

test('main executor: browser act writes a bounded audit-chain entry after dispatch', async () => {
  const harness = await runLoop({
    executorTools: {
      'executor_browser_act': {
        inputSummary: 'click button',
        output: '{"status":"acted"}',
        success: true,
        toolCallRecordId: 'tool-call-1',
      },
    },
    toolArgs: { action: 'click', nodeId: 42, text: 'must not enter the audit chain' },
    toolName: 'executor_browser_act',
  })

  assert.ok(harness.dispatchedExecutor.length > 0)
  const entries = harness.fake.auditLog.entries.filter(
    (entry) => entry['action'] === 'executor.browser.action.dispatched',
  )
  assert.ok(entries.length > 0)
  assert.deepEqual(entries[0]?.['metadata'], {
    action: 'click',
    nodeId: 42,
    runId: RUN_ID,
    toolCallId: 'call-1',
  })
  assert.equal(entries[0]?.['resourceId'], 'tool-call-1')
})

test('main executor: command run audits only the argv program, never its arguments', async () => {
  const harness = await runLoop({
    executorTools: {
      'executor_command_run': {
        inputSummary: 'run command',
        output: '{"exitCode":0}',
        success: true,
        toolCallRecordId: 'tool-call-2',
      },
    },
    toolArgs: { args: ['--token=not-for-audit'], program: 'tool' },
    toolName: 'executor_command_run',
  })

  const entries = harness.fake.auditLog.entries.filter(
    (entry) => entry['action'] === 'executor.command.run.dispatched',
  )
  assert.ok(entries.length > 0)
  assert.deepEqual(entries[0]?.['metadata'], {
    program: 'tool',
    runId: RUN_ID,
    toolCallId: 'call-1',
  })
})

test('main executor: an executor call is timed by the executor toolset', async () => {
  // The toolset answers with the command TTL plus a margin; without the
  // lookup the call would fall back to the ordinary timeout.
  const harness = await runLoop({
    executorTools: {
      'executor_command_run': { inputSummary: 'call', output: '{"success":true}', success: true },
    },
    toolArgs: { server: 'kelpie', tool: 'navigate' },
    toolName: 'executor_command_run',
  })
  assert.deepEqual(harness.dispatchedExecutor, ['executor_command_run'])
  assert(harness.executorTimeoutLookups.includes('executor_command_run'),
    'the dispatched executor command receives its canonical timeout lookup')
})

// Meta's models call `default.<tool>` for a tool offered as `<tool>`. The main
// loop prepares every call before running it, so the preflight has to resolve
// the name as dispatch does — and so does the ledger's claim decision.
const namespacedExecutorCall = () => runLoop({
  executorTools: {
    'executor_browser_act': { inputSummary: 'call', output: '{"success":true}', success: true },
  },
  toolArgs: { server: 'kelpie', tool: 'navigate' },
  toolName: 'default.executor_browser_act',
})

test('main executor: a namespaced executor call is authorized and dispatched as the offered tool', async () => {
  const harness = await namespacedExecutorCall()
  const contents = harness.result.messages.map((message) =>
    (typeof message.content === 'string' ? message.content : ''))
  assert.ok(!contents.some((content) => content.includes('tool_denied')), JSON.stringify(contents))
  assert.deepEqual(harness.dispatchedExecutor, ['executor_browser_act'])
})

test('main executor: a namespaced executor call is claimed in the tool-effect ledger before it runs', async () => {
  const harness = await namespacedExecutorCall()
  const claim = harness.fake.toolEffects.get(effectKey({ runId: RUN_ID, toolCallId: 'call-1' }))
  assert.ok(claim, 'an external dispatch under a provider prefix ran without a durable claim')
  assert.equal(claim['state'], 'completed')
})

test('main executor: a namespaced coding wait keeps rewriting the one thought-process line it opened', async () => {
  // Lines keyed as the recorder keys them, so the wait's rewrite lands only
  // on a line opened under the same name.
  const lines = new Map<string, string>()
  const thinkingRecorder: ThinkingRecorder = {
    appendMessage: async () => 1n,
    appendReasoning: async () => undefined,
    appendStatus: async () => undefined,
    appendToolLine: async (toolName, summary) => { lines.set(toolName, `${toolName}: ${summary}`) },
    close: async () => undefined,
    linkToolCall: async () => undefined,
    publishMessage: async () => undefined,
    replaceToolLine: async (toolName, text) => {
      if (lines.has(toolName)) lines.set(toolName, `${toolName}: ${text}`)
    },
  }
  const waited: string[] = []
  const codingSessions: NonNullable<ExecutorToolset['codingSessions']> = {
    descriptors: [{ description: 'wait', inputSchema: { properties: {}, type: 'object' }, toolName: 'coding_session_wait' }],
    execute: async (toolName, _args, _callId, hooks) => {
      waited.push(toolName)
      await hooks?.onProgress?.('coding_session_wait', 'Claude Code: working — 14 steps (Bash 7, Edit 3)')
      return { inputSummary: 'wait', output: 'The turn ended.', success: true }
    },
    server: 'coding-sessions',
  }
  await runLoop({
    codingSessions,
    thinkingRecorder,
    toolArgs: { sessionId: 'a' },
    // Meta's models prefix the offered name.
    toolName: 'default.coding_session_wait',
  })
  assert.deepEqual(waited, ['coding_session_wait'])
  assert.deepEqual([...lines.entries()].filter(([name]) => name === 'coding_session_wait'), [
    ['coding_session_wait', 'coding_session_wait: Claude Code: working — 14 steps (Bash 7, Edit 3)'],
  ], 'one line, under the offered name, and rewritten in place')
})

test('main executor: a loaded browser operation returns its tool result', async () => {
  const harness = await runLoop({
    executorTools: {
      'executor_browser_open': {
        inputSummary: 'call',
        output: JSON.stringify({ content: [{ text: 'Page loaded: Example Domain', type: 'text' }], success: true }),
        success: true,
      },
    },
    toolArgs: { server: 'kelpie', tool: 'navigate' },
    toolName: 'executor_browser_open',
  })
  const seen = toolMessage(harness.result, 'Page loaded: Example Domain')
  assert.match(seen, /Page loaded: Example Domain/)
})
