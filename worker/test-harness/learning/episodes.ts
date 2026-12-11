// Learning episodes, replayed as real conversation turns: the person's prompt,
// the scripted model making exactly the visible reference transcript's calls
// against the episode's world snapshot, its closing reply, then the person's
// feedback in the same conversation. Consolidation is the real
// `memory.run.consolidate` handler over each episode run (L3 arms only).
import { executeRunMemoryConsolidationJob, buildRunMemoryConsolidationJobPayload } from '../../src/run/memory-consolidation.js'
import { executeRunJob } from '../../src/run/execute.js'
import { MemoryConsolidationExtractionSchema, OrchestrateDecideJobPayloadSchema,
  RunCompletionFollowupJobPayloadSchema, RunExecuteJobPayloadSchema,
  type RunExecuteJobPayload } from '@nessie/schemas'
import type { ConsolidationCandidateExtractor } from '@nessie/memory'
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
import { acquisitionFixture } from './prospective-feedback.js'
import type { ArmSpec } from './arms.js'
import { executeOrchestrateDecideJob } from '../../src/run/orchestrate.js'
import { executeRunCompletionFollowup } from '../../src/run/execute/completion-followup.js'
import { observeWriterWire, writerEndpoint } from './writer-cap-wire.js'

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
    if (episode.feedback) {
      await context.prisma.message.create({ data: { threadId: run.threadId, role: 'user', content: episode.feedback,
        userId: org.scope.userId } })
    }
    const messages = await context.prisma.message.findMany({ where: { threadId: run.threadId },
      orderBy: { createdAt: 'asc' }, select: { id: true } })
    return { ...run, messageIds: messages.map((message) => message.id) }
  } finally {
    context.worlds.release(org.scope.organizationId)
  }
}

export const replayFeedbackStudy = async (context: HarnessContext, org: ArmOrganization, fixture: LearningFixture,
  treatment: NonNullable<ArmSpec['feedbackTreatment']>): Promise<EpisodeRun[]> => {
  if (!context.model || !fixture.feedbackStudy) throw new Error('The registered study requires scripted training.')
  const model = context.model
  const initial = await replayEpisode(context, org, acquisitionFixture(431), fixture.episodes[0]!)
  const episode = fixture.episodes[1]!
  const { postLearningFollowup } = await import('../../../api/test-harness/learning-followup.js')
  const messageId = await postLearningFollowup(context.prisma, org.scope, initial.threadId,
    fixture.feedbackStudy[treatment])
  const decide = await context.prisma.queueJob.findUniqueOrThrow({
    where: { idempotencyKey: `orchestrate:${messageId}` },
  })
  await executeOrchestrateDecideJob(context.deps, OrchestrateDecideJobPayloadSchema.parse(decide.payload))
  const run = await context.prisma.run.findFirstOrThrow({
    where: { triggerMessageId: messageId, agentId: org.scope.agentId },
  })
  if (run.threadId !== initial.threadId) throw new Error('The follow-up must wake the agent in the original thread.')
  const job = await context.prisma.queueJob.findFirstOrThrow({ where: { topic: 'run.execute', runId: run.id } })
  const payload = RunExecuteJobPayloadSchema.parse(job.payload)
  const world = acquisitionFixture(593)
  context.worlds.activate(org.scope.organizationId, openWorld(world, episode.snapshot, 'learning'))
  // The scripted model indexes by all assistant messages, including the first run's committed reply.
  model.setPhase({ kind: 'episode', scenario: episodeScenario(world, episode.id, episode.calls, episode.reply, 1) })
  try {
    if (await runToCompletion(context, payload) !== 'completed') throw new Error('The follow-up run did not complete.')
    const names = episode.calls.map(call => exposedToolName(call.tool))
    const actual = await context.prisma.toolCall.findMany({
      where: { runId: run.id, toolName: { in: names } }, orderBy: { startedAt: 'asc' },
      select: { toolName: true, success: true },
    })
    if (actual.length !== names.length || actual.some((call, index) => !call.success || call.toolName !== names[index])) {
      throw new Error('The scripted second training example did not produce its frozen tool transcript.')
    }
  } finally {
    model.setPhase({ kind: 'idle' })
    context.worlds.release(org.scope.organizationId)
  }
  const completion = await context.prisma.queueJob.findUniqueOrThrow({ where: {
    idempotencyKey: `run-completion-followup:${run.id}`,
  } })
  const followup = RunCompletionFollowupJobPayloadSchema.parse(completion.payload)
  await executeRunCompletionFollowup(context.deps, followup)
  const messages = await context.prisma.message.findMany({ where: { threadId: run.threadId },
    orderBy: { createdAt: 'asc' }, select: { id: true } })
  return [initial, { episodeId: episode.id, runId: run.id, threadId: run.threadId, payload,
    toolNames: [...new Set(episode.calls.map(call => exposedToolName(call.tool)))], messageIds: messages.map(row => row.id) }]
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
  record: (step: AcquisitionStep) => void, treatment?: NonNullable<ArmSpec['feedbackTreatment']>): Promise<void> => {
  const followupOnly = treatment !== undefined
  const missing = missingAcquisitionEpisode(fixture.episodes.map(episode => episode.id), runs.map(run => run.episodeId))
  if (missing) {
    record(missing)
    return
  }
  for (const [index, run] of (followupOnly ? runs.slice(-1) : runs).entries()) {
    const observe = (progress: AcquisitionProgress) => record({ ...progress, sourceRunId: run.runId })
    context.model?.setUtilityAnswer(context.mode === 'mock'
      ? scriptedExtraction(fixture, run, followupOnly || index === runs.length - 1) : null)
    try {
      observe({ stage: 'source', code: 'checking' })
      const job = followupOnly ? await context.prisma.queueJob.findUniqueOrThrow({
        where: { idempotencyKey: `memory-run-consolidate:${run.runId}` },
      }) : null
      const payload = buildRunMemoryConsolidationJobPayload(run.payload)
      if (followupOnly) {
        const [source, followup] = await Promise.all([
          context.prisma.run.findUniqueOrThrow({ where: { id: run.runId }, select: { finishedAt: true } }),
          context.prisma.message.findUniqueOrThrow({ where: { id: run.payload.messageId },
            select: { createdAt: true, threadId: true, role: true } }),
        ])
        if (!source.finishedAt || followup.threadId !== run.threadId || followup.role !== 'user') {
          throw new Error('Follow-up source has no valid human cutoff.')
        }
        const included = followup.createdAt <= source.finishedAt
        observe({ stage: 'source', code: included ? 'feedback_cutoff' : 'feedback_outside_cutoff',
          postedAt: followup.createdAt.toISOString(), cutoff: source.finishedAt.toISOString() })
        if (!included) throw new Error('Follow-up was posted after its run cutoff.')
      }
      const extract = createMemoryCandidateExtractor({
        prisma: context.prisma, ledgerIdentity: context.deps.ledgerIdentity,
        runInference: async (prisma, request) => {
          const model = request.agent.model ?? ''
          const cap = followupOnly ? context.writerMaxCompletionTokens : undefined
          const maxOutputTokensOverride = cap ?? request.maxOutputTokensOverride
          const invoke = () => runInferenceGraph(prisma, { ...request, maxOutputTokensOverride,
            onInferenceAttempt: async attempt => {
              observe({ stage: 'extraction', code: 'provider_request_ready' })
              await request.onInferenceAttempt?.(attempt)
            },
          })
          const result = cap === undefined ? await invoke() : await observeWriterWire({ model, cap }, async () => {
            try { return { result: await invoke() } } catch (error) { return { error } }
          }).then(({ result: outcome, response, requestHashWithoutCap }) => {
            observe({ stage: 'extraction', code: 'writer_wire', maxCompletionTokens: cap, endpoint: writerEndpoint,
              model, reasoningEffort: 'low', requestHashWithoutCap, response })
            if ('error' in outcome) throw outcome.error
            return outcome.result
          })
          context.acquisitionTraces?.push({ key: `${freeze.key}/${index}`, status: result.status,
            sourceRunId: payload.runId,
            requestedParameters: { model: request.agent.model ?? null, provider: request.agent.provider ?? null,
              temperature: request.modelConfig.temperature ?? null, reasoningEffort: request.reasoningEffort ?? null,
              maxOutputTokens: maxOutputTokensOverride ?? null, responseFormat: request.responseFormat?.type ?? null },
            output: !followupOnly && typeof result.finalAnswer === 'string' ? result.finalAnswer : null })
          return result
        },
      }, { origin: payload.origin, sourceRunId: payload.runId, observe })
      const candidateExtractor: ConsolidationCandidateExtractor = treatment === undefined
        ? frozenExtractor(freeze.cache, `${freeze.key}/${index}`, extract, observe)
        : async input => {
            const expected = fixture.feedbackStudy?.[treatment]
            const received = expected !== undefined && input.messages.some(message => message.id === run.payload.messageId
              && message.role === 'user' && message.content === expected)
            observe({ stage: 'extraction', code: received ? 'followup_received' : 'followup_missing',
              messageCount: input.messages.length })
            if (!received) throw new Error('Writer input did not contain the admitted second human turn.')
            const output = MemoryConsolidationExtractionSchema.parse(await extract(input))
            const initial = new Set(runs[0]!.messageIds)
            const second = new Set(run.messageIds.filter(id => !initial.has(id)))
            observe({ stage: 'extraction', code: 'proposal_sources', candidates: output.candidates.map(candidate => ({
              kind: candidate.kind ?? null, citesInitialRun: candidate.sourceMessageIds.some(id => initial.has(id)),
              citesSecondRun: candidate.sourceMessageIds.some(id => second.has(id)),
              citesSecondHumanTurn: candidate.sourceMessageIds.includes(run.payload.messageId),
            })) })
            return output
          }
      await executeRunMemoryConsolidationJob({
        observe, candidateExtractor,
        captureConfig: { modelClient: context.deps.modelClient, pool: context.pool, lexicalOnly: context.lexicalOnly },
        ...(context.deps.ledgerIdentity ? { ledgerIdentity: context.deps.ledgerIdentity } : {}),
        prisma: context.prisma,
      }, job?.payload ?? payload)
    } finally {
      context.model?.setUtilityAnswer(null)
    }
    // No queue workers run in this harness; completion follow-ups cannot mutate the frozen audit.
  }
}
