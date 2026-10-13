import type { InferenceResult, ProviderMessage } from '@nessie/runtime'
import type { BudgetLimits } from './loop-budget.js'
import type { LoopResumeState } from './loop-resume.js'

export const resumeStateFrom = (over: Partial<LoopResumeState> = {}): LoopResumeState => ({
  budgetRecoveryAttempted: false,
  compactionAttempts: 0,
  compactionLastIteration: null,
  elapsedMs: 0,
  invocations: [],
  iterations: 1,
  lastAssistantText: '',
  outputFinalizationPending: false,
  outputFinalizationReason: null,
  outputFinalizationUsed: false,
  messages: [{ content: 'go', role: 'user' }],
  pendingToolCalls: null,
  retriesUsed: 0,
  signatureCounts: {},
  toolCallsUsed: 0,
  toolFailureCounts: {},
  toolMs: 0,
  toolResults: {},
  woundDown: false,
  ...over,
})

const HIGH = 1_000_000

export const budget = (over: Partial<BudgetLimits>): BudgetLimits => ({
  maxIterations: HIGH,
  maxToolCalls: HIGH,
  maxWallclockMs: HIGH,
  maxTokens: HIGH,
  maxCostCents: HIGH,
  toolIdleLimitMs: HIGH,
  ...over,
})

// One scripted tool turn; each fixture owns its eventual completion or cancellation.
export const toolCallInference = (outputText: string): InferenceResult => ({
  correlationId: undefined,
  finishReason: undefined,
  invocations: [],
  model: 'test-model',
  outputText,
  provider: 'openai',
  requestId: 'req-1',
  toolCalls: [{ arguments: { n: Math.random() }, toolCallId: 'tc-1', toolName: 'noop' }],
})

export const noopCallbacks = () => ({
  onIterationStart: async () => undefined,
  onToolCallStart: async () => undefined,
  onToolCallEnd: async () => undefined,
  onTextDelta: async () => undefined,
  onBudgetExhausted: async () => undefined,
})

export const initial: ProviderMessage[] = [{ content: 'go', role: 'user' }]

export const finalAnswerInference = (outputText: string): InferenceResult => ({
  correlationId: undefined,
  finishReason: 'stop',
  invocations: [],
  model: 'test-model',
  outputText,
  provider: 'openai',
  requestId: 'req-1',
  toolCalls: [],
})

