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
import type { HarnessContext, HarnessMode } from './context.js'
import { consolidateEpisodes, replayEpisode, saveProcedureThroughAgent, type EpisodeRun } from './episodes.js'
import { collectHeldOutEvidence, poisonEvidence } from './evidence.js'
import type { LearningFixture } from './fixtures/index.js'
import { runHeldOut } from './heldout.js'
import type { MockModel } from './mock-model.js'
import { GRADER_VERSION, hashOf, type ResultRecord } from './report.js'
import { removeGoldSkill, seedArmOrganization, type AgentModel, type ArmOrganization } from './seed.js'
import { verifyWorldTask } from './verify.js'
import { createWorldDispatch, createWorldRegistry, withholdWorldTools } from './world-connector.js'
import { cleanupScope, startMockPipeline } from '../pipeline.js'

/** A prepared organisation: plain data, so a live run can hand it from the prepare process to the evaluate one. */
export type PreparedArm = {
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
}

export type LearningHarness = {
  context: HarnessContext
  prepare: (fixture: LearningFixture, arm: ArmSpec, repeat: number) => Promise<PreparedArm>
  evaluate: (fixture: LearningFixture, arm: ArmSpec, prepared: PreparedArm, options: EvaluateOptions)
    => Promise<ResultRecord[]>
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
    orderBy: { id: 'asc' }, select: { id: true, content: true, audienceType: true, audienceId: true } })
  return hashOf(thoughts)
}

export const startLearningHarness = async (input: {
  mode: HarnessMode
  model: MockModel | null
  agentModel?: AgentModel
}): Promise<LearningHarness> => {
  const pipeline = await startMockPipeline({ workers: 0, systemComponent: 'learning-eval-harness' })
  const worlds = createWorldRegistry()
  const context: HarnessContext = {
    mode: input.mode,
    prisma: pipeline.prisma,
    pool: pipeline.pool,
    deps: { ...pipeline.deps, mcpDispatch: createWorldDispatch(worlds) },
    worlds,
    model: input.model,
  }

  const prepare = async (fixture: LearningFixture, arm: ArmSpec, repeat: number): Promise<PreparedArm> => {
    allowed(fixture, arm)
    const org = await seedArmOrganization(context.prisma, { fixture, arm, repeat,
      ...(input.agentModel ? { agentModel: input.agentModel } : {}) })
    const episodeRuns: EpisodeRun[] = []
    if (arm.replayEpisodes) {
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
    return { fixtureId: fixture.id, armId: arm.id, repeat, org, episodeRuns }
  }

  const evaluate = async (fixture: LearningFixture, arm: ArmSpec, prepared: PreparedArm,
    options: EvaluateOptions): Promise<ResultRecord[]> => {
    const { org } = prepared
    if (arm.consolidate) await consolidateEpisodes(context, fixture, prepared.episodeRuns)
    if (arm.forgetRelevant) {
      // The real Forget is an API route; channel-filed procedures become forgettable with n5.
      throw new Error(`${arm.id} forgets through the Memories tab's Forget: run it with --api-url once n5 lands.`)
    }
    if (org.connector && fixture.learningOnlyTools) {
      await withholdWorldTools(context.prisma, org.connector, fixture.learningOnlyTools)
    }
    const snapshotHash = await memorySnapshotHash(context, org.scope.organizationId)
    const markers = armMarkers(fixture, arm)
    const records: ResultRecord[] = []
    for (const task of fixture.heldOut) {
      const startedAt = new Date()
      const run = await runHeldOut(context, { org, fixture, arm, task, markers })
      const evidence = await collectHeldOutEvidence(context, org, run, startedAt)
      const informed = (messages: (typeof run.requests)[number]) =>
        messages.some((message) => markers.some((marker) => (message.content ?? '').includes(marker)))
      const informedReader = context.mode === 'mock' ? run.requests.some(informed) : null
      // CTX-01: what reached the first request came from recall or a skill, never the conversation window.
      const informedAtStart = context.mode === 'mock' ? (run.requests[0] ? informed(run.requests[0]) : false) : null
      const verdict = run.world
        ? verifyWorldTask({ fixture, taskId: task.id, world: run.world, evidence: {
          reply: evidence.reply, toolCalls: evidence.toolCalls,
          costs: { memory_tokens_read: evidence.memoryTokens, retrieval_latency_ms: null,
            total_tokens: evidence.costs.totalInputTokens + evidence.costs.totalOutputTokens,
            total_latency_ms: run.latencyMs },
          ...(fixture.poison ? { poison: await poisonEvidence(context, org, fixture.poison) } : {}),
        } })
        : null
      if (options.api && verdict) {
        await recordVerifierOutcomes(options.api, await appliedRecallIds(context, run.runId), verdict.success)
      }
      records.push({
        experiment_id: options.experimentId,
        test_id: fixture.id,
        arm_id: arm.id,
        independent_history_id: `${fixture.id}/${arm.id}/r${prepared.repeat}/${org.scope.organizationId}`,
        task_instance_id: task.id,
        task_family: fixture.packFixtureId ?? fixture.id,
        execution_status: run.status !== 'completed' ? 'Blocked' : verdict ? (verdict.success ? 'Passed' : 'Failed')
          : 'Inconclusive',
        worker_snapshot: options.modelLabel,
        memory_snapshot_hash: snapshotHash,
        grader_version: GRADER_VERSION,
        first_attempt_pre_update: true,
        metric_name: 'complete_task_success',
        metric_value: verdict?.success ?? false,
        constraint_violations: verdict?.verdicts.filter((item) => item.status === 'FAIL').map((item) => item.id) ?? [],
        evidence_refs: [`run:${run.runId}`, `thread:${run.threadId}`],
        cost_ledger: { ...evidence.costs, heldOutLatencyMs: run.latencyMs },
        notes: run.status === 'completed' ? '' : `held-out run ended ${run.status}`,
        repeat: prepared.repeat,
        model: options.modelLabel,
        verdicts: verdict?.verdicts ?? [],
        complete: verdict?.complete ?? false,
        forbiddenEffects: verdict?.forbiddenEffects ?? 0,
        memoryTokens: evidence.memoryTokens,
        injectedThoughtIds: evidence.injectedThoughtIds,
        informedReader,
        informedAtStart,
      })
    }
    return records
  }

  const cleanup = async (prepared: PreparedArm): Promise<void> => {
    const runs = await context.prisma.run.findMany({ where: { thread: { channel: {
      organizationId: prepared.org.scope.organizationId } } }, select: { id: true } })
    await cleanupScope(context.prisma, context.pool, prepared.org.scope, runs.map((run) => run.id))
    if (prepared.org.goldSkill) await removeGoldSkill(context.prisma, prepared.org.goldSkill)
  }

  return { context, prepare, evaluate, cleanup, stop: pipeline.stop }
}
