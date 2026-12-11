// The run manifest (deep.agent's `learningRunManifestSchema`): what a result
// set was measured with, so two reports can be compared or refused.
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import type { LearningRunManifest } from '@deep/agent'
import type { AgentEffort } from '@nessie/schemas'

import type { ArmSpec } from './arms.js'
import type { HarnessMode } from './context.js'
import type { LearningFixture } from './fixtures/index.js'
import { GRADER_VERSION, hashOf, TOOL_ADAPTER_VERSION } from './report.js'
import { privateFixtureMaterial } from './verify.js'

export const buildManifest = (input: {
  repoRoot: string
  sourceRevision?: string
  experimentId: string
  mode: HarnessMode
  model: string
  effort?: AgentEffort
  fixtures: readonly LearningFixture[]
  arms: readonly ArmSpec[]
  repeats: number
  retrieval?: 'hybrid' | 'lexical'
  writerMaxCompletionTokens?: number
}): LearningRunManifest => {
  const git = (args: string[]) => execFileSync('git', args, { cwd: input.repoRoot, encoding: 'utf8' }).trim()
  const workerPackage = JSON.parse(readFileSync(join(input.repoRoot, 'worker/package.json'), 'utf8')) as {
    dependencies?: Record<string, string> }
  const fixtureHashes = Object.fromEntries(input.fixtures.map((fixture) =>
    [fixture.id, hashOf({ public: fixture, private: privateFixtureMaterial(fixture) })]))
  const pairedFeedback = input.arms.some(arm => arm.feedbackTreatment)
  return {
    experimentId: input.experimentId,
    owner: process.env['NESSIE_LEARNING_OWNER'] ?? git(['config', 'user.name']),
    date: new Date().toISOString().slice(0, 10),
    hypothesis: pairedFeedback ? 'Corrective human feedback improves learned procedure acquisition and held-out success.'
      : 'Learned memory (L3) is at least the raw-history (B3) and stateless (B0) baselines on paired held-out '
      + 'success at no more than the per-turn memory budget (evals.md, wave-1 gates).',
    studyDesign: pairedFeedback
      ? 'Same two scripted training examples, one actual human follow-up per arm, with disjoint held-out variants.'
        + (input.writerMaxCompletionTokens === undefined ? ''
          : ` Experiment writer completion cap ${input.writerMaxCompletionTokens} tokens for both arms.`)
      : 'Frozen audit over scripted common-history episodes with real extraction and readers: '
      + 'one organisation per (fixture, arm, repeat, held-out task), consolidation only before the task.',
    comparisonArms: input.arms.map((arm) => arm.id),
    independentUnit: 'common learning history/world; isolated organisations and repeated reader rollouts are not independent histories',
    worker: { provider: process.env['NESSIE_MODEL_PROVIDER'] ?? 'openai', modelSnapshot: input.model,
      reasoningMode: input.effort ?? null, temperature: null, seed: null },
    writer: { modelSnapshot: input.mode === 'mock' ? 'scripted mock extraction' : input.model },
    verifier: { version: GRADER_VERSION, privateToEvaluator: true },
    environment: {
      adapterVersion: TOOL_ADAPTER_VERSION,
      initialSnapshotHash: hashOf(input.fixtures.map((fixture) => privateFixtureMaterial(fixture))),
      toolSchemaHash: hashOf(input.fixtures.map((fixture) => fixture.world?.tools ?? [])),
    },
    memory: {
      // Every arm starts from an empty organisation.
      initialSnapshotHash: hashOf([]),
      embeddingVersion: input.retrieval === 'lexical' ? null : process.env['NESSIE_EMBEDDING_MODEL'] ?? null,
      retrieverVersion: input.retrieval === 'lexical' ? 'scoped PostgreSQL lexical retrieval (no embeddings)' : 'scoped hybrid retrieval',
      tokenizer: 'characters / 4 (the run\'s own estimator)',
      budgetTokens: Math.max(...input.fixtures.flatMap((fixture) =>
        fixture.heldOut.map((task) => task.maxInjectedMemoryTokens))),
    },
    revisions: {
      nessie: input.sourceRevision ?? git(['rev-parse', 'HEAD']),
      deepAgentPin: workerPackage.dependencies?.['@deep/agent'] ?? 'none',
      remember: 'offline (no Remember connection)',
    },
    fixtureHashes,
    repeats: input.repeats,
    statistics: { paired: true, clusterUnit: 'fixture', executionSeeds: [] },
    auditFeedbackToLearnerAllowed: false,
  }
}
