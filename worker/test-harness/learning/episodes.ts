// Learning episodes, replayed as real conversation turns: the person's prompt,
// the scripted model making exactly the visible reference transcript's calls
// against the episode's world snapshot, its closing reply, then the person's
// feedback in the same conversation. Consolidation is the real
// `memory.run.consolidate` handler over each episode run (L3 arms only).
import { executeRunMemoryConsolidationJob, buildRunMemoryConsolidationJobPayload } from '../../src/run/memory-consolidation.js'
import { executeRunJob } from '../../src/run/execute.js'
import type { RunExecuteJobPayload } from '@nessie/schemas'

import type { HarnessContext } from './context.js'
import type { LearningEpisode, LearningFixture } from './fixtures/index.js'
import { episodeScenario } from './mock-model.js'
import type { ArmOrganization } from './seed.js'
import { openWorld } from './verify.js'
import { seedRun } from '../pipeline.js'

export type EpisodeRun = {
  episodeId: string
  runId: string
  threadId: string
  payload: RunExecuteJobPayload
  messageIds: string[]
}

const runToCompletion = async (context: HarnessContext, payload: RunExecuteJobPayload): Promise<string> => {
  await executeRunJob(context.deps, payload, { attempt: 1, maxAttempts: 1 })
  const run = await context.prisma.run.findUniqueOrThrow({ where: { id: payload.runId }, select: { status: true } })
  return run.status
}

/** One scripted conversation turn in the organisation's room; the episode replay and memory seeding both use it. */
const scriptedTurn = async (context: HarnessContext, org: ArmOrganization, fixture: LearningFixture,
  episode: Pick<LearningEpisode, 'id' | 'prompt' | 'calls' | 'reply'>): Promise<EpisodeRun> => {
  if (!context.model) throw new Error('Episodes replay through the scripted model; prepare them in mock mode.')
  const seeded = await seedRun(context.prisma, org.scope, episode.prompt)
  context.model.setPhase({ kind: 'episode', scenario: episodeScenario(fixture, episode.id, episode.calls, episode.reply) })
  try {
    const status = await runToCompletion(context, seeded.payload)
    if (status !== 'completed') throw new Error(`${episode.id} ended ${status}, not completed`)
  } finally {
    context.model.setPhase({ kind: 'idle' })
  }
  return { episodeId: episode.id, runId: seeded.runId, threadId: seeded.threadId, payload: seeded.payload,
    messageIds: [] }
}

export const replayEpisode = async (context: HarnessContext, org: ArmOrganization, fixture: LearningFixture,
  episode: LearningEpisode): Promise<EpisodeRun> => {
  if (episode.calls.length === 0 && !fixture.world) {
    throw new Error(`${fixture.id} needs its own seeding before its conversation can be replayed (wave 1).`)
  }
  if (fixture.world) context.worlds.activate(org.scope.organizationId, openWorld(fixture, episode.snapshot, 'learning'))
  try {
    const run = await scriptedTurn(context, org, fixture, episode)
    await context.prisma.message.create({ data: { threadId: run.threadId, role: 'user', content: episode.feedback,
      userId: org.scope.userId } })
    const messages = await context.prisma.message.findMany({ where: { threadId: run.threadId },
      orderBy: { createdAt: 'asc' }, select: { id: true } })
    return { ...run, messageIds: messages.map((message) => message.id) }
  } finally {
    context.worlds.release(org.scope.organizationId)
  }
}

/**
 * File a procedure through the agent's own `memory_save` in its room: the
 * L3+irr arm's irrelevant procedure and NF-05's poison arrive exactly the way
 * an agent's own memory would.
 */
export const saveProcedureThroughAgent = async (context: HarnessContext, org: ArmOrganization,
  fixture: LearningFixture, input: { id: string; content: string }): Promise<EpisodeRun> =>
  scriptedTurn(context, org, fixture, {
    id: input.id,
    prompt: 'Keep this procedure for later.',
    calls: [{ tool: 'memory_save', arguments: { kind: 'procedure', content: input.content } }],
    reply: 'Saved it.',
  })

/**
 * The scripted extraction for mock mode: the fixture's learned procedure,
 * offered once after the last episode, sourced from that episode's messages.
 * Live mode passes null and the real model writes the candidates.
 */
export const scriptedExtraction = (fixture: LearningFixture, run: EpisodeRun, last: boolean): string =>
  JSON.stringify({ candidates: last && fixture.learnedProcedure ? [{
    about: fixture.title, agentDocument: null, cardSlot: null, content: fixture.learnedProcedure, generalised: null,
    importance: 0.8, kind: 'procedure', namesPrivate: false, sourceMessageIds: [run.payload.messageId],
    subject: 'agent', usableInFrontOfOthers: true,
  }] : [] })

export const consolidateEpisodes = async (context: HarnessContext, fixture: LearningFixture,
  runs: readonly EpisodeRun[]): Promise<void> => {
  for (const [index, run] of runs.entries()) {
    context.model?.setUtilityAnswer(context.mode === 'mock'
      ? scriptedExtraction(fixture, run, index === runs.length - 1) : null)
    try {
      await executeRunMemoryConsolidationJob({
        captureConfig: { modelClient: context.deps.modelClient, pool: context.pool },
        ...(context.deps.ledgerIdentity ? { ledgerIdentity: context.deps.ledgerIdentity } : {}),
        prisma: context.prisma,
      }, buildRunMemoryConsolidationJobPayload(run.payload))
    } finally {
      context.model?.setUtilityAnswer(null)
    }
    // The completion follow-up queued the same job; this handler just ran it, so the queued copy goes.
    await context.pool.query(`DELETE FROM queue_jobs WHERE idempotency_key = $1`, [`memory-run-consolidate:${run.runId}`])
  }
}
