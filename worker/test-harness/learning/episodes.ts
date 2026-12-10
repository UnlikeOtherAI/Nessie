// Learning episodes, replayed as real conversation turns: the person's prompt,
// the scripted model making exactly the visible reference transcript's calls
// against the episode's world snapshot, its closing reply, then the person's
// feedback in the same conversation. Consolidation is the real
// `memory.run.consolidate` handler over each episode run (L3 arms only).
import { executeRunMemoryConsolidationJob, buildRunMemoryConsolidationJobPayload } from '../../src/run/memory-consolidation.js'
import { executeRunJob } from '../../src/run/execute.js'
import type { RunExecuteJobPayload } from '@nessie/schemas'
import { renderProcedureMarkdown } from '@remember-ninja/learning'

import type { HarnessContext } from './context.js'
import { exposedToolName, type LearningEpisode, type LearningFixture } from './fixtures/index.js'
import { episodeScenario } from './mock-model.js'
import type { ArmOrganization } from './seed.js'
import { openWorld } from './verify.js'
import { seedRun } from '../pipeline.js'
import { prepareNativeEpisode } from './native-episodes.js'
import { createMemoryCandidateExtractor } from '../../src/run/memory-candidate-extraction.js'
import { frozenExtractor, type ExtractionCache } from './frozen-extraction.js'
import { runInferenceGraph } from '../../src/run/inference.js'
import { missingAcquisitionEpisode, type AcquisitionProgress, type AcquisitionStep } from './acquisition-progress.js'

export type EpisodeRun = {
  toolNames: string[]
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
    toolNames: [...new Set(episode.calls.map(call => fixture.world?.tools.some(tool => tool.name === call.tool)
      ? exposedToolName(call.tool) : call.tool))],
    messageIds: [] }
}

export const replayEpisode = async (context: HarnessContext, org: ArmOrganization, fixture: LearningFixture,
  episode: LearningEpisode): Promise<EpisodeRun> => {
  if (episode.calls.length === 0 && !fixture.world) {
    if (fixture.id !== 'NF-09') throw new Error(`No native episode setup for ${fixture.id}.`)
    episode = await prepareNativeEpisode(context, org, episode, fixture.variantSeed)
  }
  if (fixture.world) context.worlds.activate(org.scope.organizationId, openWorld(fixture, episode.snapshot, 'learning'))
  try {
    const run = await scriptedTurn(context, org, fixture, episode)
    if (fixture.id === 'NF-09') {
      const calls = await context.prisma.toolCall.findMany({ where: { runId: run.runId,
        toolName: { startsWith: 'kb_' } }, select: { toolName: true, success: true } })
      const expected = ['kb_list', 'kb_folder_create', 'kb_folder_create', 'kb_document_compose'].sort()
      if (calls.some(call => call.success !== true)
        || JSON.stringify(calls.map(call => call.toolName).sort()) !== JSON.stringify(expected)) {
        throw new Error(`Native reference tools did not all succeed; inspect run ${run.runId} in organisation ${org.scope.organizationId}.`)
      }
    }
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
    about: fixture.title, agentDocument: null, cardSlot: null,
    content: renderProcedureMarkdown({ applicability: fixture.title, inputs: 'Use the current request and current tool results.',
      preconditions: 'Confirm access and applicability before acting.',
      steps: (fixture.world?.tools ?? []).reduce((text, tool) => text.replaceAll(tool.name, exposedToolName(tool.name)),
        fixture.learnedProcedure),
      'completion-checks': 'Check the tool results against the current request.', recovery: 'Stop on refusal or an unexpected result.',
      'evidence-and-limitations': 'Observed in this source run only; applicability elsewhere is unverified.' }),
    descriptor: fixture.title, applicability: fixture.title, uncertainty: 0.5, provenance: 'observed',
    procedure: { toolNames: run.toolNames },
    generalised: null,
    importance: 0.8, kind: 'procedure', namesPrivate: false, sourceMessageIds: [run.payload.messageId],
    subject: 'agent', usableInFrontOfOthers: true,
  }] : [] })

export const consolidateEpisodes = async (context: HarnessContext, fixture: LearningFixture,
  runs: readonly EpisodeRun[], freeze: { cache: ExtractionCache; key: string },
  record: (step: AcquisitionStep) => void): Promise<void> => {
  const missing = missingAcquisitionEpisode(fixture.episodes.map(episode => episode.id), runs.map(run => run.episodeId))
  if (missing) {
    record(missing)
    return
  }
  for (const [index, run] of runs.entries()) {
    const observe = (progress: AcquisitionProgress) => record({ ...progress, sourceRunId: run.runId })
    context.model?.setUtilityAnswer(context.mode === 'mock'
      ? scriptedExtraction(fixture, run, index === runs.length - 1) : null)
    try {
      observe({ stage: 'source', code: 'checking' })
      const payload = buildRunMemoryConsolidationJobPayload(run.payload)
      await executeRunMemoryConsolidationJob({
        observe,
        candidateExtractor: frozenExtractor(freeze.cache, `${freeze.key}/${index}`,
          createMemoryCandidateExtractor({ prisma: context.prisma, ledgerIdentity: context.deps.ledgerIdentity,
            runInference: async (prisma, request) => {
              const result = await runInferenceGraph(prisma, { ...request, onInferenceAttempt: async attempt => {
                observe({ stage: 'extraction', code: 'provider_request_ready' })
                await request.onInferenceAttempt?.(attempt)
              } })
              context.acquisitionTraces?.push({ key: `${freeze.key}/${index}`, status: result.status,
                sourceRunId: payload.runId,
                requestedParameters: { model: request.agent.model ?? null, provider: request.agent.provider ?? null,
                  temperature: request.modelConfig.temperature ?? null,
                  reasoningEffort: request.reasoningEffort ?? null,
                  maxOutputTokens: request.maxOutputTokensOverride ?? null,
                  responseFormat: request.responseFormat?.type ?? null },
                output: typeof result.finalAnswer === 'string' ? result.finalAnswer : null })
              return result
            } },
            { origin: payload.origin, sourceRunId: payload.runId, observe }), observe),
        captureConfig: { modelClient: context.deps.modelClient, pool: context.pool, lexicalOnly: context.lexicalOnly },
        ...(context.deps.ledgerIdentity ? { ledgerIdentity: context.deps.ledgerIdentity } : {}),
        prisma: context.prisma,
      }, payload)
    } finally {
      context.model?.setUtilityAnswer(null)
    }
    // No queue workers run in this harness; completion follow-ups cannot mutate the frozen audit.
  }
}
