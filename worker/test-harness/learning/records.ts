// One held-out task's result, in deep.agent's record shape plus Nessie's metrics.
import type { ArmSpec } from './arms.js'
import type { RunCosts, HeldOutEvidence } from './evidence.js'
import type { LearningFixture } from './fixtures/index.js'
import type { HeldOutRun } from './heldout.js'
import { GRADER_VERSION, hashOf, TOOL_ADAPTER_VERSION, type HarnessRecord } from './report.js'
import type { ArmOrganization } from './seed.js'
import type { TaskVerdict } from './verify.js'

export type RecordInput = {
  experimentId: string
  modelLabel: string
  fixture: LearningFixture
  arm: ArmSpec
  repeat: number
  org: ArmOrganization
  run: HeldOutRun
  evidence: HeldOutEvidence
  verdict: TaskVerdict | null
  memorySnapshotHash: string
  informedReader: boolean | null
  informedAtStart: boolean | null
}

/** The pack's cost fields as Nessie measures them; null where the run records nothing yet. */
export const packCosts = (costs: RunCosts, memoryChannelTokens: number | null, latencyMs: number, retrievalLatencyMs: number | null = null) => ({
  memory_tokens_read: memoryChannelTokens,
  retrieval_latency_ms: retrievalLatencyMs,
  total_tokens: costs.totalInputTokens + costs.totalOutputTokens,
  total_latency_ms: latencyMs,
})

export const buildRecord = (input: RecordInput): HarnessRecord => {
  const { evidence, run, verdict } = input
  const heldOut = evidence.costs.heldOutInputTokens + evidence.costs.heldOutOutputTokens
  const total = evidence.costs.totalInputTokens + evidence.costs.totalOutputTokens
  const status = run.status !== 'completed' ? 'Blocked' : verdict ? verdict.status : 'Inconclusive'
  return {
    record: {
      experimentId: input.experimentId,
      testIds: input.fixture.catalogueIds,
      fixture: input.fixture.id,
      task: run.taskId,
      arm: input.arm.id,
      repeat: input.repeat,
      model: input.modelLabel,
      writerModel: input.arm.consolidate ? input.modelLabel : null,
      embeddingModel: evidence.embeddingModel,
      retrieverVersion: evidence.embeddingModel ? 'scoped-hybrid + procedure-index/1' : 'scoped-lexical + procedure-index/1',
      promptVersion: null,
      toolAdapterVersion: TOOL_ADAPTER_VERSION,
      independentHistoryId: `${input.fixture.id}/${hashOf({ episodes: input.fixture.episodes,
        heldOut: input.fixture.heldOut, world: input.fixture.world }).slice(0, 20)}`,
      learningEpisodeOrder: input.arm.replayEpisodes ? input.fixture.episodes.map((episode) => episode.id) : [],
      readerRolloutSeed: null,
      worldSnapshotHash: hashOf(run.world?.evidence().states[0] ?? null),
      memorySnapshotHash: input.memorySnapshotHash,
      graderVersion: GRADER_VERSION,
      firstAttemptPreUpdate: true,
      executionStatus: status,
      verdicts: verdict?.verdicts ?? [],
      costs: {
        totalCalls: evidence.costs.totalCalls,
        totalTokens: total,
        // Everything outside the held-out run: consolidation, embeddings and seeding (episode replay is scripted).
        memoryWriteTokens: total - heldOut,
        memoryReadTokens: evidence.memoryChannelTokens ?? 0,
        // Nessie has no curator model, by design.
        curatorTokens: 0,
        latencyMs: run.latencyMs,
      },
      constraintViolations: verdict?.verdicts.filter((item) => item.verdict === 'FAIL').map((item) => item.id) ?? [],
      graderAbstained: verdict === null,
      evidenceRefs: [`run:${run.runId}`, `thread:${run.threadId}`],
      ...(run.status === 'completed' ? {} : { notes: `held-out run ended ${run.status}` }),
    },
    nessie: {
      costScopeId: input.org.scope.organizationId,
      retrievalLatencyMs: evidence.retrievalLatencyMs,
      totalInputTokens: evidence.costs.totalInputTokens, totalOutputTokens: evidence.costs.totalOutputTokens,
      heldOutInputTokens: evidence.costs.heldOutInputTokens, heldOutOutputTokens: evidence.costs.heldOutOutputTokens,
      heldOutMaxOutputTokens: evidence.costs.heldOutMaxOutputTokens,
      toolCalls: evidence.toolCalls, appliedThoughtIds: evidence.appliedThoughtIds,
      ...(run.world ? { worldEvidence: run.world.evidence() } : {}),
      memoryChannelTokens: evidence.memoryChannelTokens,
      injectedThoughtIds: evidence.injectedThoughtIds,
      informedReader: input.informedReader,
      informedAtStart: input.informedAtStart,
      forbiddenEffects: verdict?.forbiddenEffects ?? 0,
      estimatedCost: evidence.costs.estimatedCost,
      estimatedCostCurrency: evidence.costs.estimatedCostCurrency,
      heldOutRunId: run.runId,
    },
  }
}
