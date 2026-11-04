// The run manifest (deep.agent's `learningRunManifestSchema`): what a result
// set was measured with, so two reports can be compared or refused.
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import type { ArmSpec } from './arms.js'
import type { HarnessMode } from './context.js'
import type { LearningRunManifest } from './engine/index.js'
import type { LearningFixture } from './fixtures/index.js'
import { GRADER_VERSION, hashOf, TOOL_ADAPTER_VERSION } from './report.js'
import { privateFixtureMaterial } from './verify.js'

export const ENGINE_COPY_SHA = 'e04a810'

export const buildManifest = (input: {
  repoRoot: string
  experimentId: string
  mode: HarnessMode
  model: string
  fixtures: readonly LearningFixture[]
  arms: readonly ArmSpec[]
  repeats: number
}): LearningRunManifest => {
  const git = (args: string[]) => execFileSync('git', args, { cwd: input.repoRoot, encoding: 'utf8' }).trim()
  const workerPackage = JSON.parse(readFileSync(join(input.repoRoot, 'worker/package.json'), 'utf8')) as {
    dependencies?: Record<string, string> }
  const fixtureHashes = Object.fromEntries(input.fixtures.map((fixture) =>
    [fixture.id, hashOf({ public: fixture, private: privateFixtureMaterial(fixture) })]))
  return {
    experimentId: input.experimentId,
    owner: process.env['NESSIE_LEARNING_OWNER'] ?? git(['config', 'user.name']),
    date: new Date().toISOString().slice(0, 10),
    hypothesis: 'Learned memory (L3) is at least the raw-history (B3) and stateless (B0) baselines on paired held-out '
      + 'success at no more than the per-turn memory budget (evals.md, wave-1 gates).',
    studyDesign: 'Frozen audit over common history: episodes replayed into one organisation per (fixture, arm, '
      + 'repeat), consolidation only before the held-out tasks, held-out tasks in new conversations.',
    comparisonArms: input.arms.map((arm) => arm.id),
    independentUnit: 'organisation per (fixture, arm, repeat)',
    worker: { provider: process.env['NESSIE_MODEL_PROVIDER'] ?? 'openai', modelSnapshot: input.model,
      reasoningMode: null, temperature: null, seed: null },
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
      embeddingVersion: process.env['NESSIE_EMBEDDING_MODEL'] ?? null,
      retrieverVersion: null,
      tokenizer: 'characters / 4 (the run\'s own estimator)',
      budgetTokens: Math.max(...input.fixtures.flatMap((fixture) =>
        fixture.heldOut.map((task) => task.maxInjectedMemoryTokens))),
    },
    revisions: {
      nessie: git(['rev-parse', 'HEAD']),
      deepAgentPin: workerPackage.dependencies?.['@deep/agent'] ?? 'none',
      deepAgentEngineCopy: ENGINE_COPY_SHA,
      remember: 'offline (no Remember connection)',
    },
    fixtureHashes,
    repeats: input.repeats,
    statistics: { paired: true, clusterUnit: 'fixture', executionSeeds: [] },
    auditFeedbackToLearnerAllowed: false,
  }
}
