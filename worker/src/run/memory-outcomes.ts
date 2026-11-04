import type { PrismaClient } from '@prisma/client'
import {
  recallLedgerDbOf,
  recordRecallOutcome,
  type RecallLedgerDb,
  type RecallOutcomeSource,
  type RecordedRecallOutcome,
} from '@nessie/memory'
import { LedgerAttributionError } from '@nessie/runtime'
import { readPostedByRunId, type RunExecuteJobPayload } from '@nessie/schemas'

import type { RunContext } from './execute/types.js'
import {
  agentMemoryEnabled,
  reportLearnedUse,
  runMemoryPerson,
  type LearnedMemoryService,
} from './learned-memory.js'
import { enqueueRunMemoryConsolidation } from './memory-consolidation.js'

/**
 * How the memories a run applied turned out, written by the run pipeline
 * (docs/standards/agent-memories.md → "Use"): the person's next turn as Jev
 * judged it, and a run that failed or was cancelled after applying one. The
 * verifier route and thumbs reactions write through the same
 * `recordRecallOutcome` in the API. A completed run writes nothing by itself:
 * completion is not evidence of correctness.
 */

type OutcomeDeps = {
  learnedMemory?: LearnedMemoryService | null
  prisma: PrismaClient
}

/**
 * Tell the memory service how the learned memories among `decided` turned out,
 * as the person the evidence came from. Only rows read as a memory-service
 * revision carry one, and only a pass or a fail is reported. Never awaited.
 */
const reportOutcomes = async (
  deps: OutcomeDeps,
  input: {
    actorContext: RunExecuteJobPayload['actorContext']
    agentId: string
    channelId: string
    decided: readonly RecordedRecallOutcome[]
    outcome: 'fail' | 'pass'
    runId: string
    source: RecallOutcomeSource
    teamId: string | null
  },
): Promise<void> => {
  const service = deps.learnedMemory ?? null
  const learned = input.decided.flatMap((row) => row.rememberRevisionId && row.rememberBundleHash
    ? [{ bundleHash: row.rememberBundleHash, revisionId: row.rememberRevisionId }] : [])
  if (!service || learned.length === 0 || !input.teamId) return
  if (!(await agentMemoryEnabled(deps.prisma, input.agentId))) return
  const person = await runMemoryPerson(deps.prisma, input.actorContext, {
    agentId: input.agentId, channelId: input.channelId, runId: input.runId, teamId: input.teamId,
  })
  if (!person) return
  reportLearnedUse(service, person, {
    contextTokens: 0, cost: 0, descriptors: learned, kind: 'outcome',
    outcome: input.outcome, reason: input.source, runId: input.runId,
  })
}

/**
 * A run that failed or was cancelled after applying a memory: `fail` for the
 * memories it applied, and for nothing it was merely shown. Best effort: the
 * run's own outcome is already written, and a lost verdict costs ranking.
 */
export const recordTerminalRunOutcome = async (
  deps: OutcomeDeps & { searchConfig: { pool: RecallLedgerDb } },
  payload: RunExecuteJobPayload,
  run: { agentId: string; channelId: string; organizationId: string; runId: string; teamId: string | null },
): Promise<void> => {
  try {
    const decided = await recordRecallOutcome({
      reportAs: payload.actorContext,
      organizationId: run.organizationId, outcome: 'fail', source: 'terminal', target: { runId: run.runId },
    }, deps.searchConfig.pool)
    if (!payload.actorContext.actionContext.uoaIdentity) await reportOutcomes(deps, {
      actorContext: payload.actorContext, agentId: run.agentId, channelId: run.channelId, decided,
      outcome: 'fail', runId: run.runId, source: 'terminal', teamId: run.teamId,
    })
  } catch (error) {
    console.warn(`[worker.memory] terminal outcome for run ${run.runId} was not recorded:`,
      error instanceof Error ? error.message : error)
  }
}

/**
 * What a failed or cancelled run leaves for learning: `fail` for the memories
 * it applied, and the job that files its episode — what was asked, where it
 * stopped, what it tried — with no extraction call (`consolidateRunMemories`).
 * A run on a person's own subscription consolidates nothing, as on completion;
 * one without the user and team attribution capture requires files no episode.
 */
export const settleUnsuccessfulRunLearning = async (
  deps: OutcomeDeps & { searchConfig: { pool: RecallLedgerDb } },
  payload: RunExecuteJobPayload,
  context: Pick<RunContext, 'agent' | 'channel' | 'run'>,
): Promise<void> => {
  await recordTerminalRunOutcome(deps, payload, {
    agentId: context.agent.id,
    channelId: context.channel.id,
    organizationId: context.channel.organizationId,
    runId: context.run.id,
    teamId: context.channel.owningTeamId ?? payload.actorContext.tenant.teamId ?? null,
  })
  if (context.run.personalInferenceSnapshot != null) return
  try {
    await enqueueRunMemoryConsolidation(deps.prisma, payload)
  } catch (error) {
    if (error instanceof LedgerAttributionError) return
    console.warn(`[worker.memory] episode for unsuccessful run ${context.run.id} was not queued:`,
      error instanceof Error ? error.message : error)
  }
}

/**
 * The run that wrote the turn right before a person's message, when that turn
 * is an agent's reply in the same conversation: its own reply thread when
 * `rootMessageId` is given (null: the main chat), the whole thread otherwise.
 * Structural: the message row's author role and `postedByRunId`, nothing read.
 */
export const previousReplyRunId = async (
  prisma: Pick<PrismaClient, 'message'>,
  input: { createdAt: Date; messageId: string; rootMessageId?: string | null; threadId: string },
): Promise<string | null> => {
  const scope = input.rootMessageId === undefined
    ? {}
    : input.rootMessageId === null
      ? { rootMessageId: null }
      : { OR: [{ id: input.rootMessageId }, { rootMessageId: input.rootMessageId }] }
  const previous = await prisma.message.findFirst({
    where: {
      threadId: input.threadId, id: { not: input.messageId }, deletedAt: null,
      role: { not: 'system' }, createdAt: { lte: input.createdAt }, ...scope,
    },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    select: { metadata: true, role: true },
  })
  return previous?.role === 'assistant' ? readPostedByRunId(previous.metadata) : null
}

/**
 * The person's next turn, as Jev judged it in the decision it was making
 * anyway: a correction fails the memories the previous reply's run applied,
 * a non-correction says nothing about whether the work succeeded. Nothing is
 * written without a confident correction or when no agent reply came right
 * before. Best effort, after the decision is pinned.
 */
export const recordNextTurnOutcome = async (
  deps: OutcomeDeps,
  input: {
    actorContext: RunExecuteJobPayload['actorContext']
    channelId: string
    correctsPreviousReply: boolean | undefined
    organizationId: string
    trigger: { createdAt: Date; id: string; rootMessageId?: string | null }
    threadId: string
  },
): Promise<void> => {
  if (input.correctsPreviousReply !== true) return
  try {
    const runId = await previousReplyRunId(deps.prisma, {
      createdAt: input.trigger.createdAt, messageId: input.trigger.id,
      ...(input.trigger.rootMessageId === undefined ? {} : { rootMessageId: input.trigger.rootMessageId }),
      threadId: input.threadId,
    })
    if (!runId) return
    const outcome = 'fail'
    const decided = await recordRecallOutcome({
      reportAs: input.actorContext,
      organizationId: input.organizationId, outcome, source: 'next_turn', target: { runId },
    }, recallLedgerDbOf(deps.prisma))
    if (decided.length === 0) return
    const run = await deps.prisma.run.findUnique({ where: { id: runId }, select: { agentId: true } })
    if (!run) return
    if (!input.actorContext.actionContext.uoaIdentity) await reportOutcomes(deps, {
      actorContext: input.actorContext, agentId: run.agentId, channelId: input.channelId, decided,
      outcome, runId, source: 'next_turn',
      teamId: input.actorContext.tenant.teamId ?? input.actorContext.actionContext.teamId ?? null,
    })
  } catch (error) {
    console.warn(`[worker.memory] next-turn outcome for message ${input.trigger.id} was not recorded:`,
      error instanceof Error ? error.message : error)
  }
}
