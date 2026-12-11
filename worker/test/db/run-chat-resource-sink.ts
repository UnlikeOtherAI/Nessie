import assert from 'node:assert/strict'
import { createMockRunInference, parseScenario } from '@nessie/mock-llm'
import { runAgenticLoop } from '../../src/run/agentic-loop.js'
import { runKbPageReadTool } from '../../src/run/pa-tools/knowledge.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'

/** The real loop delivers the native tool result to a deterministic, in-process consumer. */
export const scriptedPageRead = async (context: BuiltinToolRuntimeContext, pageId: string, attempt: string, versionId?: string) => {
  const args = versionId ? { pageId, versionId } : { pageId }
  const toolName = 'kb_page_read'
  const script = createMockRunInference(parseScenario({ name: 'conversation-page-read', turns: [
    { toolCalls: [{ toolName, toolCallId: attempt, arguments: args }] }, { text: 'Finished.' },
  ] }))
  const requests: { tool: string; input: unknown }[] = []
  const effects: string[] = []
  const result = await runAgenticLoop({
    budget: { maxIterations: 3, maxToolCalls: 2, maxTokens: 10000, maxCostCents: 100,
      maxWallclockMs: 120000, toolIdleLimitMs: 60000 },
    callbacks: { onBudgetExhausted: async () => {}, onIterationStart: async () => {}, onTextDelta: async () => {},
      onToolCallStart: async () => {}, onToolCallEnd: async () => {} }, tools: [],
    initialMessages: [{ role: 'user', content: `Read page ${pageId}` }],
    executeTool: async (tool, input) => {
      requests.push({ tool, input })
      assert.equal(tool, toolName)
      assert.deepEqual(input, args)
      const read = await runKbPageReadTool(context, args)
      return { success: true, inputSummary: read.inputSummary, output: read.outputPreview }
    },
    runInference: async messages => {
      for (const m of messages) if (m.role === 'tool' && m.toolCallId === attempt) effects.push(m.content)
      return script(messages)
    },
  })
  assert.equal(result.finalText, 'Finished.')
  assert.equal(requests.length, 1)
  assert.equal(effects.length, 1)
  return { requests, effects }
}
