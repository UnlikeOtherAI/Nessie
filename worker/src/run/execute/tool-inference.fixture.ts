import type { InferenceResult, InvocationRecord } from '@nessie/runtime'

const makeInvocation = (): InvocationRecord => ({
  invocationId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  latencyMs: 1,
  model: 'gpt-5-mini',
  operationType: 'chat',
  provider: 'openai',
  requestId: 'req-1',
  usage: { totalTokens: 1 },
})

export const toolCallTurn = (toolName: string, args: Record<string, unknown>,
  toolCallId = 'call-1'): InferenceResult => ({
  finishReason: 'tool-call',
  invocations: [makeInvocation()],
  model: 'gpt-5-mini',
  outputText: '',
  provider: 'openai',
  requestId: 'req-1',
  toolCalls: [{ arguments: args, toolCallId, toolName }],
})

export const finalTurn = (outputText = 'Done.'): InferenceResult => ({
  invocations: [makeInvocation()],
  model: 'gpt-5-mini',
  outputText,
  provider: 'openai',
  requestId: 'req-2',
  toolCalls: [],
})

