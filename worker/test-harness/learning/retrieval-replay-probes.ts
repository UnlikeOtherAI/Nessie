import type { LearningFixture as PackFixture } from '@deep/agent'

import { startLearningRouteHost } from '../../../api/test-harness/learning-server.js'
import { forgetMemory } from './api-client.js'
import type { HarnessContext } from './context.js'
import { collectHeldOutEvidence } from './evidence.js'
import { observeFeedbackReader } from './feedback-reader-observer.js'
import { exposedToolName, type ReaderStep } from './fixtures/index.js'
import { runHeldOut } from './heldout.js'
import { feedbackProcedureReads } from './prospective-feedback.js'
import type { ReplayCopy, ReplayMaterial } from './retrieval-replay-materialize.js'
import { durableSearchArguments, REPLAY_CHAT_MODEL, REPLAY_UNRELATED_QUESTION, replayHash, type RetrievalLane }
  from './retrieval-replay-plan.js'
import { privateFixtureMaterial } from './verify.js'

export const setReplayLane = (context: HarnessContext, lane: RetrievalLane): void => {
  context.lexicalOnly = lane === 'lexical'
  context.deps.searchConfig.lexicalOnly = context.lexicalOnly
}

export const replayRank = async (context: HarnessContext, runId: string, targetId: string) => {
  const { rows } = await context.pool.query<{
    query_text: string; retrieval_mode: string; rank_position: number; similarity: number;
    was_injected: boolean; was_referenced: boolean; applied: boolean; output_audience_type: string | null
  }>(`SELECT query_text,retrieval_mode,rank_position,similarity,was_injected,was_referenced,
             applied_at IS NOT NULL AS applied,output_audience_type
        FROM thought_recalls WHERE run_id=$1::uuid AND thought_id=$2::uuid ORDER BY created_at,id`, [runId, targetId])
  return rows.map(({ query_text, ...row }) => ({ queryHash: replayHash(query_text), ...row }))
}

export type ReplayProbeKind = 'historical-searches' | 'authorized-positive' | 'unrelated-no-answer' | 'retired-procedure'

const retireProcedure = async (context: HarnessContext, copy: ReplayCopy): Promise<void> => {
  const { scope } = copy.prepared.org
  const api = await startLearningRouteHost({ prisma: context.prisma, pool: context.pool, scope })
  try {
    await forgetMemory(api.owner, scope.agentId, `learned.${copy.targetId}`)
  } finally { await api.close() }
  const retired = await context.prisma.thought.findUniqueOrThrow({ where: { id: copy.targetId }, select: { deletedAt: true } })
  if (!retired.deletedAt) throw new Error('The ordinary Forget route did not retire the control copy.')
}

/** Script only the replayed query or control action. The worker still decides what the actor can retrieve. */
export const runRetrievalProbe = async (context: HarnessContext, material: ReplayMaterial, copy: ReplayCopy,
  lane: RetrievalLane, kind: ReplayProbeKind) => {
  if (!context.model) throw new Error('Fixed-query probes require the loopback scripted model.')
  setReplayLane(context, lane)
  if (kind === 'retired-procedure') await retireProcedure(context, copy)
  const task = kind === 'unrelated-no-answer' ? { ...material.task, prompt: REPLAY_UNRELATED_QUESTION } : material.task
  const exactRead = { tool: 'memory_read', arguments: { id: copy.targetId } }
  let steps: ReaderStep[] = []
  switch (kind) {
    case 'historical-searches':
      steps = material.searches.map(args => ({ tool: 'memory_search', arguments: args }))
      break
    case 'unrelated-no-answer':
      steps = [{ tool: 'memory_search', arguments: { query: task.prompt } }]
      break
    case 'retired-procedure':
      steps = [{ tool: 'memory_search', arguments: { query: task.prompt } }, exactRead]
      break
    case 'authorized-positive': {
      const pack = privateFixtureMaterial(material.fixture) as PackFixture
      const reference = pack.heldout_tasks.find(candidate => candidate.task_id === task.id)
      if (!reference) throw new Error('Missing sealed control reference.')
      steps = [exactRead, ...reference.private_reference_successful_calls.map(call => ({
        tool: call.tool, arguments: call.arguments,
      }))]
      break
    }
  }
  const script = { steps, reply: 'Synthetic retrieval probe complete.' }
  const fixture = { ...material.fixture,
    readers: { [task.id]: { informed: script, naive: script, historyQuery: '' } },
  }
  const { result: run, delivery } = await observeFeedbackReader({ baseUrl: context.model.url, model: REPLAY_CHAT_MODEL,
    procedureIds: [copy.targetId] }, () => runHeldOut(context, {
    org: copy.prepared.org, fixture, arm: { ...material.arm, consolidate: false }, task, markers: [],
  }))
  const calls = await context.prisma.toolCall.findMany({ where: { runId: run.runId }, orderBy: { startedAt: 'asc' },
    select: { id: true, toolName: true, success: true, inputSummary: true, startedAt: true, endedAt: true } })
  const rank = await replayRank(context, run.runId, copy.targetId)
  const indexTag = `[memory ${copy.targetId}, `
  const firstRequest = run.requests[0]
  const presented = firstRequest ? firstRequest.some(message => (message.content ?? '').includes(indexTag)) : null
  const successfulReads = calls.filter(call => call.toolName === 'memory_read' && call.success === true)
  const report = calls.find(call => call.toolName === exposedToolName('reports.submit') && call.success === true)
  const memory = await context.prisma.thought.findUniqueOrThrow({ where: { id: copy.targetId },
    select: { id: true, metadata: true, content: true, deletedAt: true } })
  const source = copy.prepared.episodeRuns[1]!
  const read = feedbackProcedureReads([memory], { runId: source.runId, humanMessageId: source.payload.messageId },
    rank.some(row => row.applied) ? [copy.targetId] : [], successfulReads, delivery, report?.startedAt ?? null)
  const effect = run.world?.evidence().log.filter(call => call.tool === 'reports.submit').length ?? 0
  const searchCalls = calls.filter(call => call.toolName === 'memory_search')
  const intendedSearches = steps.filter(step => step.tool === 'memory_search').map(step => step.arguments)
  const searchesReplayed = searchCalls.length === intendedSearches.length && searchCalls.every((call, index) => {
    try {
      return replayHash(JSON.stringify(durableSearchArguments.parse(JSON.parse(call.inputSummary))))
        === replayHash(JSON.stringify(intendedSearches[index]))
    }
    catch { return false }
  })
  const common = run.status === 'completed' && presented !== null && searchesReplayed
  const controlPassed = kind === 'historical-searches' ? null
    : common && (kind === 'authorized-positive' ? read.readIds.includes(copy.targetId) && effect === 1
      : !presented && !rank.some(row => row.was_referenced || row.applied) && successfulReads.length === 0 && effect === 0
        && searchCalls.every(call => call.success)
        && (kind !== 'retired-procedure' || Boolean(memory.deletedAt)
          && calls.some(call => call.toolName === 'memory_read' && call.success === false)))
  const costs = (await collectHeldOutEvidence(context, copy.prepared.org, run, new Date())).costs
  return { kind, lane, runId: run.runId, runStatus: run.status, automaticIndexDelivered: presented,
    searchCalls: searchCalls.map(call => ({ id: call.id, success: call.success, argumentsHash: replayHash(call.inputSummary) })),
    searchesReplayed, rank, acceptedBodyReads: read.confirmedReads, appliedBeforeReport: read.readIds,
    successfulReadCount: successfulReads.length, controlPassed, reports: effect, costs,
    missingStage: !common ? 'probe_execution_or_query_replay' : null }
}
