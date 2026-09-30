import { markRecallsInjected } from '@nessie/memory'
import type { DisclosureViewer, LiveEntitlements } from '@nessie/runtime'
import type { RunExecuteJobPayload } from '@nessie/schemas'
import { buildMemoryContext, retrieveRelevantMemories } from './memory.js'
import { RETRIEVED_CONTEXT_TOKEN_BUDGET, retrieveRelevantHistory } from './history-recall.js'
import { estimateTokens } from '../context-management.js'
import { prepareLearningGuidance } from './learning-guidance.js'
import type { ExecutionDependencies, RunContext } from './types.js'
import type { PrivateTodoRecallScope } from './agent-todo-disclosure.js'

/** One reader selection; Remember cohorts never recover equivalent legacy Thought/history instructions. */
export const prepareRunRecall = async (
  deps: ExecutionDependencies,
  context: RunContext,
  payload: RunExecuteJobPayload,
  input: { prompt: string; recall: boolean; projectWriteRecall: boolean;
    liveEntitlements?: LiveEntitlements; viewer: DisclosureViewer; privateTodoScope?: PrivateTodoRecallScope },
) => {
  const learning = input.recall
    ? await prepareLearningGuidance(deps, context, payload, input.prompt)
    : { mode: 'disabled' as const, context: null }
  if (learning.mode !== 'legacy') return { memories: [], memoryContext: learning.context }
  const memories = await retrieveRelevantMemories(deps, context, payload, input.prompt, input.liveEntitlements, {
    holdsProjectWriteTools: input.projectWriteRecall,
    privateTodoScope: input.privateTodoScope,
  })
  const legacyContext = buildMemoryContext(memories)
  const history = await retrieveRelevantHistory(deps, context, payload, {
    holdsProjectWriteTools: input.projectWriteRecall,
    privateTodoScope: input.privateTodoScope,
    liveEntitlements: input.liveEntitlements,
    prompt: input.prompt,
    tokenBudget: Math.max(0, RETRIEVED_CONTEXT_TOKEN_BUDGET - estimateTokens(legacyContext ?? '')),
    viewer: input.viewer,
  })
  const injectedRecallIds = memories.flatMap((memory) => memory.recallId ? [memory.recallId] : [])
  if (injectedRecallIds.length) await markRecallsInjected(injectedRecallIds, deps.searchConfig.pool)
  return { memories, memoryContext: [legacyContext, history.context]
    .filter((value): value is string => Boolean(value)).join('\n\n') || null }
}
