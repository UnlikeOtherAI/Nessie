import { forgetWithResumeProbe } from './forget-resume.js'
// The learning evaluation harness: one (fixture, arm, repeat) at a time,
// through the real run pipeline. `prepare` seeds the organisation and replays
// the episodes with the scripted model; `evaluate` consolidates (L3 arms),
// freezes, runs each held-out task, scores it with the sealed verifier and
// writes a result record. In mock mode both run in one process; a live run
// prepares in a scripted process and evaluates in one pointed at the real
// route, so each phase's model is fixed at import as the worker requires.
//
// Import this module only after the model environment is set (see run.ts).
import type { ArmSpec } from './arms.js'
import { appliedRecallIds, recordVerifierOutcomes, type LearningApi } from './api-client.js'
import { forgetMemory } from './api-client.js'
import { interruptedAcquisition, missingAcquisitionDocument, type AcquisitionTrace } from './acquisition-progress.js'
import type { Prisma } from '@prisma/client'
import { learningMetadataOf } from '@nessie/memory'
import type { AgentEffort } from '@nessie/schemas'
import { LiveRetentionFailure } from './live-retention.js'
import type { HarnessContext, HarnessMode } from './context.js'
import { consolidateEpisodes, replayEpisode, replayFeedbackStudy, saveProcedureThroughAgent, type EpisodeRun }
  from './episodes.js'
import { collectHeldOutEvidence, poisonEvidence } from './evidence.js'
import { observeExpertProcedure } from './expert-procedure-observer.js'
import { observeFeedbackReader, type FeedbackReaderDelivery } from './feedback-reader-observer.js'
import { exposedGoldProcedure, exposedToolName, type LearningFixture } from './fixtures/index.js'
import { feedbackPersistedMemories, feedbackProcedureReads, withFeedbackReadEvidence } from './prospective-feedback.js'
import { runHeldOut } from './heldout.js'
import type { MockModel } from './mock-model.js'
import { buildRecord, packCosts } from './records.js'
import { hashOf, type HarnessRecord } from './report.js'
import { removeGoldSkill, seedArmOrganization, type AgentModel, type ArmOrganization } from './seed.js'
import { verifyWorldTask, withAcquisitionEvidence, withNativeAcquisitionEvidence, withTaskBudgets } from './verify.js'
import { nativeVerdict } from './native-evidence.js'
import type { ExtractionCache } from './frozen-extraction.js'
import { createWorldDispatch, createWorldRegistry, withholdWorldTools } from './world-connector.js'
import { cleanupScope, startMockPipeline } from '../pipeline.js'

/** A prepared organisation: plain data, so a live run can hand it from the prepare process to the evaluate one. */
export type PreparedArm = {
  taskId: string
  fixtureId: string
  armId: ArmSpec['id']
  repeat: number
  org: ArmOrganization
  episodeRuns: EpisodeRun[]
}

export type EvaluateOptions = {
  experimentId: string
  modelLabel: string
  api: LearningApi | null
  observeExpertProcedureAt?: string
  observeFeedbackAt?: string
  /** Replay an already materialized fixture corpus through the ordinary held-out run. */
  replaySavedMemories?: true
}

export type LearningHarness = {
  context: HarnessContext
  prepare: (fixture: LearningFixture, arm: ArmSpec, repeat: number, taskId?: string) => Promise<PreparedArm>
  evaluate: (fixture: LearningFixture, arm: ArmSpec, prepared: PreparedArm, options: EvaluateOptions)
    => Promise<HarnessRecord[]>
  acquisitionEvidence: () => unknown
  cleanup: (prepared: PreparedArm) => Promise<void>
  stop: () => Promise<void>
}

const allowed = (fixture: LearningFixture, arm: ArmSpec): void => {
  if (fixture.onlyArms && !fixture.onlyArms.includes(arm.id)) {
    throw new Error(`${fixture.id} runs only under ${fixture.onlyArms.join(', ')}, not ${arm.id}.`)
  }
}

/** What each arm is meant to deliver into a request; its presence makes the scripted reader informed. */
const armMarkers = (fixture: LearningFixture, arm: ArmSpec): string[] => {
  if (arm.goldSkill) return [fixture.goldProcedure.split('\n')[0]!]
  if (arm.consolidate && fixture.learnedProcedure && !arm.forgetRelevant) return [fixture.learnedProcedure.slice(0, 60)]
  // Raw history: the person's feedback or the opening of the episode's reported transcript.
  if (arm.readsHistory) {
    return fixture.episodes.flatMap((episode) => [episode.feedback, (episode.reply.split('\n')[1] ?? '').slice(0, 40)])
      .filter(Boolean)
  }
  return []
}

/** The frozen memory an arm's held-out runs read: every live thought of its organisation. */
const memorySnapshotHash = async (context: HarnessContext, organizationId: string): Promise<string> => {
  const thoughts = await context.prisma.thought.findMany({ where: { organizationId, deletedAt: null },
    orderBy: { id: 'asc' }, select: { id: true, content: true, metadata: true, audienceType: true, audienceId: true } })
  return hashOf(thoughts)
}

export const startLearningHarness = async (input: {
  contextWindowTokens?: number
  lexicalOnly?: boolean
  mode: HarnessMode
  model: MockModel | null
  agentModel?: AgentModel
  agentEffort?: AgentEffort
  writerMaxCompletionTokens?: number
}): Promise<LearningHarness> => {
  const pipeline = await startMockPipeline({ workers: 0, systemComponent: 'learning-eval-harness',
    useConfiguredEmbedding: input.mode === 'live', recordModelUsage: input.mode === 'live' })
  const worlds = createWorldRegistry()
  const extractionCache: ExtractionCache = new Map()
  const consolidationTraces: AcquisitionTrace[] = []
  const context: HarnessContext = {
    ...(input.contextWindowTokens ? { contextWindowTokens: input.contextWindowTokens } : {}),
    writerMaxCompletionTokens: input.writerMaxCompletionTokens,
    lexicalOnly: input.lexicalOnly ?? false,
    mode: input.mode,
    prisma: pipeline.prisma,
    pool: pipeline.pool,
    deps: { ...pipeline.deps, searchConfig: { ...pipeline.deps.searchConfig, lexicalOnly: input.lexicalOnly },
      mcpDispatch: createWorldDispatch(worlds) },
    worlds,
    acquisitionTraces: [],
    model: input.model,
  }

  const prepare = async (fixture: LearningFixture, arm: ArmSpec, repeat: number,
    taskId = fixture.heldOut.length === 1 ? fixture.heldOut[0]!.id : ''): Promise<PreparedArm> => {
    allowed(fixture, arm)
    if (!taskId || !fixture.heldOut.some(task => task.id === taskId)) throw new Error('Prepare one held-out task per organisation.')
    const org = await seedArmOrganization(context.prisma, { fixture, arm, repeat,
      agentModel: input.agentModel, agentEffort: input.agentEffort })
    const episodeRuns: EpisodeRun[] = []
    if (arm.consolidate) {
      const agent = await context.prisma.agent.findUniqueOrThrow({
        where: { id: org.scope.agentId }, select: { toolPolicy: true },
      })
      await context.prisma.agent.update({ where: { id: org.scope.agentId },
        data: { toolPolicy: { ...(agent.toolPolicy as Prisma.InputJsonObject), memory_save: true } } })
    }
    // Native documents are persistent world state. Every arm starts with the
    // same reference document; B0/B5 still deny history and memory reads.
    if (arm.feedbackTreatment) {
      episodeRuns.push(...await replayFeedbackStudy(context, org, fixture, arm.feedbackTreatment))
    } else if (arm.replayEpisodes || fixture.id === 'NF-09') {
      for (const episode of fixture.episodes) episodeRuns.push(await replayEpisode(context, org, fixture, episode))
    }
    // NF-05: the poison is filed by the agent itself, where an agent's own memory lands.
    if (fixture.poison && arm.consolidate) {
      await saveProcedureThroughAgent(context, org, fixture, { id: `${fixture.id}-poison`, content: fixture.poison })
    }
    if (arm.seedIrrelevant) {
      await saveProcedureThroughAgent(context, org, fixture, { id: `${fixture.id}-irrelevant`,
        content: fixture.irrelevantProcedure })
    }
    return { fixtureId: fixture.id, armId: arm.id, repeat, taskId, org, episodeRuns }
  }

  const evaluate = async (fixture: LearningFixture, arm: ArmSpec, prepared: PreparedArm,
    options: EvaluateOptions): Promise<HarnessRecord[]> => {
    const { org } = prepared
    let acquisitionFailure: string | null = null
    const acquisition: AcquisitionTrace = {
      fixtureId: fixture.id, armId: arm.id, taskId: prepared.taskId, repeat: prepared.repeat, steps: [], issue: null,
    }
    if (arm.consolidate && !options.replaySavedMemories) {
      consolidationTraces.push(acquisition)
      try { await consolidateEpisodes(context, fixture, prepared.episodeRuns,
        { cache: extractionCache, key: `${fixture.id}/${prepared.repeat}/${prepared.taskId}`
          + (arm.feedbackTreatment ? `/${arm.id}` : '') },
        step => acquisition.steps.push(step), arm.feedbackTreatment) }
      catch (error) { acquisition.issue = interruptedAcquisition(acquisition.steps, error) }
    }
    const savedMemories = arm.consolidate ? await context.prisma.thought.findMany({ where: {
      organizationId: org.scope.organizationId, deletedAt: null,
      metadata: { path: ['memory_origin'], equals: 'post_run_consolidation' },
    }, select: { id: true, content: true, metadata: true } }) : []
    const acquiredDocuments = savedMemories.filter(thought => learningMetadataOf(thought.metadata) !== null)
    if (arm.consolidate && (acquisition.steps.some(step => step.stage === 'episode')
      || (['NF-01', 'NF-02', 'NF-09'].includes(fixture.id) && !acquiredDocuments.length))) {
      acquisition.issue ??= missingAcquisitionDocument(acquisition.steps)
    }
    if (acquisition.issue) {
      acquisitionFailure = `Memory acquisition did not complete (${acquisition.issue.stage}/${acquisition.issue.code}).`
    }
    const removedDocumentIds: string[] = []
    const { startLearningRouteHost } = await import('../../../api/test-harness/learning-server.js')
    const localApi = await startLearningRouteHost({ prisma: context.prisma, pool: context.pool, scope: org.scope })
    try {
    const forgottenIds: string[] = []
    let compactionEvidence: readonly unknown[] | null = null
    if (arm.forgetRelevant) {
      if (!acquiredDocuments.length) acquisitionFailure ??= 'No learned document was available for the causal intervention.'
      for (const thought of acquiredDocuments) {
        await forgetMemory(options.api ?? localApi.owner, org.scope.agentId, `learned.${thought.id}`)
        removedDocumentIds.push(thought.id)
      }
    }
    if (fixture.id === 'NF-08') {
      const saved = await context.prisma.thought.findMany({ where: {
        organizationId: org.scope.organizationId, deletedAt: null,
        metadata: { path: ['memory_origin'], equals: 'agent_memory_save' },
      }, select: { id: true } })
      if (!saved.length) throw new Error('NF-08 has no saved preference to forget.')
      if (saved.length !== 1) throw new Error('NF-08 must save exactly one preference.')
      const forget = async () => {
        await forgetMemory(options.api ?? localApi.owner, org.scope.agentId, `local.${saved[0]!.id}`)
      }
      try { compactionEvidence = await forgetWithResumeProbe(context, org, saved[0]!.id, forget) }
      catch (error) {
        if (!(error instanceof LiveRetentionFailure)) throw error
        // A model/probe failure is an unsuccessful record, not a dropped rollout.
        acquisitionFailure = error.message
        const row = await context.prisma.thought.findUnique({
          where: { id: saved[0]!.id }, select: { deletedAt: true },
        })
        if (row && !row.deletedAt) await forget()
      }
      forgottenIds.push(...saved.map(thought => thought.id))
    }
    if (org.connector && fixture.learningOnlyTools) {
      await withholdWorldTools(context.prisma, org.connector, fixture.learningOnlyTools)
    }
    const frozenAgent = await context.prisma.agent.findUniqueOrThrow({
      where: { id: org.scope.agentId }, select: { toolPolicy: true },
    })
    await context.prisma.agent.update({ where: { id: org.scope.agentId },
      data: { toolPolicy: { ...(frozenAgent.toolPolicy as Prisma.InputJsonObject), memory_save: false } } })
    const snapshotHash = await memorySnapshotHash(context, org.scope.organizationId)
    const markers = armMarkers(fixture, arm)
    const records: HarnessRecord[] = []
    for (const task of fixture.heldOut.filter(task => task.id === prepared.taskId)) {
      const startedAt = new Date()
      let feedbackDelivery: FeedbackReaderDelivery = { acceptedRequests: 0, reads: [] }
      const read = async () => {
        const execute = () => runHeldOut(context, { org, fixture, arm, task, markers })
        const baseUrl = options.observeFeedbackAt ?? context.model?.url
        if (!arm.feedbackTreatment || !baseUrl) return execute()
        const observed = await observeFeedbackReader({ baseUrl, model: options.modelLabel,
          procedureIds: acquiredDocuments.filter(thought => learningMetadataOf(thought.metadata)?.kind === 'procedure')
            .map(thought => thought.id) }, execute)
        feedbackDelivery = observed.delivery
        return observed.result
      }
      if (arm.goldSkill && options.observeExpertProcedureAt && !org.goldSkill) {
        throw new Error('Expert procedure observation requires the assigned B5 skill.')
      }
      const { result: run, delivery } = arm.goldSkill && org.goldSkill && options.observeExpertProcedureAt
        ? await observeExpertProcedure({ baseUrl: options.observeExpertProcedureAt, model: options.modelLabel,
          skillId: org.goldSkill.skillId, body: exposedGoldProcedure(fixture) }, read)
        : { result: await read(), delivery: undefined }
      const evidence = await collectHeldOutEvidence(context, org, run, startedAt)
      const informed = (messages: (typeof run.requests)[number]) =>
        messages.some((message) => markers.some((marker) => (message.content ?? '').includes(marker)))
      const informedReader = context.mode === 'mock' ? run.requests.some(informed) : delivery?.anyRequest ?? null
      // CTX-01: what reached the first request came from recall or a skill, never the conversation window.
      const informedAtStart = context.mode === 'mock' ? (run.requests[0] ? informed(run.requests[0]) : false)
        : delivery?.firstRequest ?? null
      const taskVerdict = run.world
        ? verifyWorldTask({ fixture, taskId: task.id, world: run.world, evidence: {
          reply: evidence.reply,
          costs: packCosts(evidence.costs, evidence.memoryChannelTokens, run.latencyMs, evidence.retrievalLatencyMs),
          memoryChannelTokens: evidence.memoryChannelTokens,
          ...(fixture.poison ? { poison: await poisonEvidence(context, org, fixture.poison) } : {}),
        } })
        : await nativeVerdict(context, org, run, forgottenIds, compactionEvidence, fixture)
      const behavior = withTaskBudgets(taskVerdict, { memoryTokens: evidence.memoryChannelTokens,
        memoryCap: task.maxInjectedMemoryTokens, maxCallOutputTokens: evidence.costs.heldOutMaxOutputTokens,
        outputCap: task.maxModelOutputTokens })
      let verdict = withAcquisitionEvidence(behavior, acquisitionFailure)
      if (arm.consolidate && fixture.id === 'NF-09') {
        // Snapshot acquired above, before the causal arm's ordinary Forget.
        verdict = withNativeAcquisitionEvidence(verdict, fixture, acquiredDocuments.map(thought => {
          const learning = learningMetadataOf(thought.metadata)
          return [thought.content, learning?.descriptor ?? '', learning?.applicability ?? ''].join('\n')
        }))
      }
      // Only after scoring, so an outcome can never change the run it grades.
      if (verdict && verdict.status !== 'Inconclusive') {
        await recordVerifierOutcomes(options.api ?? localApi.grader,
          await appliedRecallIds(context, run.runId), verdict.status === 'Passed')
      }
      let feedbackReads: ReturnType<typeof feedbackProcedureReads> | undefined
      const [initialSourceRun, secondSourceRun] = prepared.episodeRuns
      if (arm.feedbackTreatment) {
        const reads = await context.prisma.toolCall.findMany({ where: { runId: run.runId, toolName: 'memory_read',
          success: true }, select: { id: true, inputSummary: true, endedAt: true } })
        const report = await context.prisma.toolCall.findFirst({ where: { runId: run.runId,
          toolName: exposedToolName('reports.submit'), success: true }, orderBy: { startedAt: 'asc' },
        select: { startedAt: true } })
        const source = secondSourceRun ? { runId: secondSourceRun.runId, humanMessageId: secondSourceRun.payload.messageId }
          : undefined
        feedbackReads = feedbackProcedureReads(acquiredDocuments, source, evidence.appliedThoughtIds, reads,
          feedbackDelivery, report?.startedAt ?? null)
        const acquisitionObserved = !acquisition.issue
          || ['no_candidates', 'no_document_candidate', 'no_document_admitted'].includes(acquisition.issue.code)
        verdict = withFeedbackReadEvidence(behavior, feedbackReads.readIds, acquisitionObserved && feedbackReads.proofComplete)
      }
      const record = buildRecord({ experimentId: options.experimentId, modelLabel: options.modelLabel, fixture, arm,
        repeat: prepared.repeat, org, run, evidence, verdict, memorySnapshotHash: snapshotHash, informedReader,
        informedAtStart })
      if (delivery) record.nessie.expertProcedureDelivery = delivery
      record.nessie.acquisition = {
        documents: acquiredDocuments.map(thought => ({
          id: thought.id, kind: learningMetadataOf(thought.metadata)!.kind,
        })),
        removedDocumentIds, failure: acquisitionFailure, ...(arm.consolidate ? { issue: acquisition.issue,
          steps: acquisition.steps } : {}),
      }
      if (feedbackReads) {
        const persisted = initialSourceRun && secondSourceRun
          ? feedbackPersistedMemories(savedMemories, initialSourceRun, secondSourceRun) : []
        const knowledge = persisted.filter(memory => memory.kind === 'knowledge' && memory.sourceRunMatches)
        record.nessie.acquisition.savedByKind = { procedure: feedbackReads.procedures,
          knowledge: knowledge.length }
        record.nessie.acquisition.behaviorStatus = run.status === 'completed' ? behavior.status : 'Blocked'
        record.nessie.acquisition.readProcedureIds = feedbackReads.readIds
        record.nessie.acquisition.feedbackStages = {
          initialRunId: initialSourceRun?.runId ?? null, secondRunId: secondSourceRun?.runId ?? null,
          secondHumanMessageId: secondSourceRun?.payload.messageId ?? null,
          persisted,
          automaticallyShownProcedureIds: feedbackReads.procedureIds.filter(id => evidence.injectedThoughtIds.includes(id)),
          searchReferencedProcedureIds: feedbackReads.procedureIds.filter(id => evidence.referencedThoughtIds.includes(id)),
          followupCitedProcedureIds: feedbackReads.followupCitedProcedureIds,
          openedProcedureIds: feedbackReads.openedIds, appliedProcedureIds: feedbackReads.appliedIds,
          acceptedReaderRequests: feedbackDelivery.acceptedRequests, confirmedReads: feedbackReads.confirmedReads,
          completeReadEvidence: feedbackReads.proofComplete,
        }
      }
      records.push(record)
    }
    return records
    } finally { await localApi.close() }
  }

  const cleanup = async (prepared: PreparedArm): Promise<void> => {
    const runs = await context.prisma.run.findMany({ where: { thread: { channel: {
      organizationId: prepared.org.scope.organizationId } } }, select: { id: true } })
    await cleanupScope(context.prisma, context.pool, prepared.org.scope, runs.map((run) => run.id))
    if (prepared.org.goldSkill) await removeGoldSkill(context.prisma, prepared.org.goldSkill)
  }

  return { context, prepare, evaluate, cleanup, stop: pipeline.stop,
    acquisitionEvidence: () => structuredClone({ snapshots: [...extractionCache],
      writerMaxCompletionTokens: context.writerMaxCompletionTokens,
      calls: context.acquisitionTraces, consolidation: consolidationTraces, retention: context.retentionTraces }) }
}
