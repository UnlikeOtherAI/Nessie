import assert from 'node:assert/strict'
import test from 'node:test'
import { runAgenticLoop } from '../src/run/agentic-loop.js'
import type { LoopResumeState } from '../src/run/loop-resume.js'

test('local collection closes and checkpoints its exchange with no model polling', async () => {
  let modelCalls = 0
  const snapshots: LoopResumeState[] = []
  const result = await runAgenticLoop({
    budget: { maxIterations: 5, maxToolCalls: 5, maxWallclockMs: 10_000 },
    callbacks: { onBudgetExhausted: async () => {}, onIterationStart: async () => {},
      onTextDelta: async () => {}, onToolCallEnd: async () => {}, onToolCallStart: async () => {},
      onCheckpoint: async state => { snapshots.push(structuredClone(state)) } },
    contextController: { prepare: async messages => messages, maintain: async messages => messages },
    initialMessages: [{ role: 'user', content: 'Použij Kelpie na iPhonu, zjisti cenu, pak pokračuj.' }],
    tools: [{ name: 'kelpie_collect', description: 'Collect local facts', inputSchema: { type: 'object', properties: {} } }],
    executeTool: async () => ({ inputSummary: 'Selected iPhone', output: '{"jobId":"job-1","state":"queued"}',
      success: true, pendingInput: { kelpieJobId: 'job-1' } }),
    runInference: async () => {
      modelCalls++
      return { correlationId: 'test', requestId: 'test', model: 'test', provider: 'openai',
        finishReason: 'tool-call', invocations: [], outputText: '',
        toolCalls: [{ toolCallId: 'collect-1', toolName: 'kelpie_collect', arguments: { wait: true } }] }
    },
  })
  assert.equal(modelCalls, 1)
  assert.deepEqual(result.pendingInput, { kelpieJobId: 'job-1' })
  const last = snapshots.at(-1)!
  assert.equal(last.pendingToolCalls, null, 'a wake cannot replay the submitted extraction')
  assert.ok(last.messages.some(message => message.role === 'tool' && message.toolCallId === 'collect-1'))
  assert.equal(result.cancelled, false)
  assert.equal(result.exhaustedBudget, null)
})
