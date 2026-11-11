import { gateRecall, RECALL_GATE_DEPTH, selectJudgedRecall, type RecallGateTurn } from '@nessie/memory'
import { attributionFromActorContext, type LedgerAttribution } from '@nessie/runtime'
import type { RunExecuteJobPayload } from '@nessie/schemas'

import type { ExecutionDependencies, RunContext, StoredConversationMessage } from './types.js'

/**
 * Jev between automatic recall's searches and the memory block
 * (docs/standards/agent-memories.md → "The relevance judge"). Each search
 * hands its ranked candidates here before anything is marked, logged or
 * admitted to the run, so a memory Jev is sure is unrelated is never recalled
 * at all: it enters no prompt, no basis and no later ranking.
 */
export type RecallJudge = {
  /** How many ranked candidates a search brings for `limit` kept. */
  depth: (limit: number) => number
  /** What to keep of `ranked`, at most `limit`. Without an answer it is the first `limit`. */
  select: <Candidate extends { id: string }>(
    ranked: readonly Candidate[],
    textOf: (candidate: Candidate) => string,
    limit: number,
  ) => Promise<Candidate[]>
}

/**
 * The turns right before the request, as the judge reads them: what people
 * and agents said, without the request itself (told apart as the prompt
 * builder tells it), platform notices or a withheld turn's placeholder.
 */
export const turnsBeforeRequest = (
  conversation: readonly StoredConversationMessage[],
  request: string,
): RecallGateTurn[] => {
  const last = conversation.at(-1)
  const before = last?.role === 'user' && last.content.trim() === request.trim()
    ? conversation.slice(0, -1) : conversation
  return before.flatMap((turn) => turn.role === 'system' || turn.applicationNotice || !turn.id || !turn.content.trim()
    ? [] : [{ content: turn.content, role: turn.role }])
}

/**
 * The judge for one run's automatic recall, or null when the run has none:
 * off Ledger there is no Jev, and a run on a person's own subscription or
 * computer keeps its evidence in its own lane, as its other Jev gates do
 * (docs/standards/tech-and-run-budgets.md → "Jev gates").
 */
export const createRecallJudge = (
  deps: Pick<ExecutionDependencies, 'decisionClient'>,
  context: RunContext,
  payload: Pick<RunExecuteJobPayload, 'actorContext'>,
  input: { conversation: readonly StoredConversationMessage[]; request: string },
): RecallJudge | null => {
  const client = deps.decisionClient
  if (!client || !input.request.trim() || context.run.personalInferenceSnapshot != null
    || context.agent.modelSubscriptionId || context.agent.localInferenceBindingId) return null
  let usage: LedgerAttribution
  try {
    usage = attributionFromActorContext(payload.actorContext, {
      agentId: context.agent.id,
      agentKind: context.agent.agentKind,
      runId: context.run.id,
    })
  } catch {
    // The run's own inference reports a billing origin it cannot use; recall goes on unjudged.
    return null
  }
  const before = turnsBeforeRequest(input.conversation, input.request)
  return {
    depth: (limit) => limit * RECALL_GATE_DEPTH,
    select: async (ranked, textOf, limit) => {
      if (limit <= 0) return []
      const candidates = ranked.slice(0, limit * RECALL_GATE_DEPTH)
      const judgement = await gateRecall(client, {
        before,
        candidates: candidates.map((candidate) => ({ id: candidate.id, text: textOf(candidate) })),
        request: input.request,
      }, usage)
      return selectJudgedRecall(candidates, judgement, limit)
    },
  }
}
