import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { isAbsolute, join, relative, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { z } from 'zod'

import type { LearningHarness } from './harness.js'
import { armSpec } from './arms.js'
import { confirmationFixture } from './confirmation.js'
import { fixtureById } from './fixtures/index.js'
import { learningAssignments, readPreparedPlan } from './plan.js'
import { feedbackStudyFixture } from './prospective-feedback.js'
import { confirmRetrievalPlan, readReplayJson, REPLAY_ARMS, REPLAY_CHAT_BASE, REPLAY_CHAT_MODEL,
  REPLAY_EMBEDDING_BASE, REPLAY_EMBEDDING_MODEL, REPLAY_MODES, replayHash, type FrozenRetrievalCase,
  type RetrievalLane } from './retrieval-replay-plan.js'

const repo = resolve(import.meta.dirname, '../../..')
const { values } = parseArgs({ options: {
  phase: { type: 'string' }, historical: { type: 'string' }, plan: { type: 'string' },
  planSha256: { type: 'string' }, output: { type: 'string' },
} })
process.argv = process.argv.slice(0, 2)
const { phase } = values
if ((phase !== 'probe' && phase !== 'evaluate') || !values.historical || !values.plan || !values.planSha256
  || !values.output || !process.env.DATABASE_URL || process.env.NESSIE_RETRIEVAL_LEASE !== 'held') {
  throw new Error('Use the Maxis lease launcher and supply the frozen plan and its exact hash.')
}
const sourceRevision = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim()
const status = execFileSync('git', ['status', '--porcelain'], { cwd: repo, encoding: 'utf8' }).trim()
const planBytes = readFileSync(values.plan)
if (status || replayHash(planBytes) !== values.planSha256) throw new Error('A clean checkout and the frozen plan are required.')
const plan = confirmRetrievalPlan(JSON.parse(planBytes.toString('utf8')), sourceRevision)
const output = resolve(values.output)
const localPath = relative(repo, output)
if (!isAbsolute(localPath) && !localPath.startsWith('..')) throw new Error('Keep synthetic replay receipts outside the checkout.')
const db = new URL(process.env.DATABASE_URL)
if (!['127.0.0.1', 'localhost', '[::1]'].includes(db.hostname) || !/learning/iu.test(db.pathname)) {
  throw new Error('The replay requires the dedicated loopback learning database.')
}
if (phase === 'evaluate' && !Reflect.get(globalThis, Symbol.for('nessie.test.loopbackOnly'))) {
  throw new Error('The held-out phase requires the loopback-only preload.')
}
const receiptPath = join(output, `${phase}-receipt.json`)
if (existsSync(receiptPath)) throw new Error('Use a new output directory for a new comparison.')
const vectorPath = join(output, 'synthetic-vectors.private.json')
const config = join(output, `${phase}.config.json`)
writeFileSync(config, '{}', { flag: 'wx' })
if (phase === 'probe' && !process.env.NESSIE_EMBEDDING_API_KEY) {
  throw new Error('The approved synthetic Ledger embedding credential is unavailable.')
}
Object.assign(process.env, { NESSIE_CONFIG_PATH: config, NESSIE_MODE: 'local',
  NESSIE_MODEL_BASE_URL: REPLAY_CHAT_BASE, NESSIE_MODEL_NAME: REPLAY_CHAT_MODEL, NESSIE_MODEL_PROVIDER: 'openai',
  NESSIE_MODEL_API_KEY: 'local-eval-only', OPENAI_API_KEY: 'local-eval-only', NESSIE_MODEL_BACKENDS: '',
  NESSIE_EMBEDDING_BASE_URL: REPLAY_EMBEDDING_BASE, NESSIE_EMBEDDING_MODEL: REPLAY_EMBEDDING_MODEL,
  NESSIE_EMBEDDING_PROVIDER: 'openai', NESSIE_EMBEDDING_SERVICE_ID: 'jina', NESSIE_DB_URL: process.env.DATABASE_URL })
for (const key of ['ANTHROPIC_API_KEY', 'GEMINI_API_KEY', 'GOOGLE_API_KEY', 'OPENROUTER_API_KEY',
  'NESSIE_MODEL_SERVICE_ID']) delete process.env[key]
if (phase === 'evaluate') process.env.NESSIE_EMBEDDING_API_KEY = 'cached-synthetic-vectors-only'

const { startMockModel } = await import('./mock-model.js')
const scriptedModel = phase === 'probe' ? await startMockModel() : null
if (scriptedModel) process.env.NESSIE_MODEL_BASE_URL = scriptedModel.url
const { startLearningHarness } = await import('./harness.js')
const { materializeReplayCopy, readReplayMaterial, replayCopySnapshot, validReplayVector }
  = await import('./retrieval-replay-materialize.js')
const { fillReplayVectors, observeReplayEgress, useReplayVectors } = await import('./retrieval-replay-embeddings.js')
const { replayRank, runRetrievalProbe, setReplayLane } = await import('./retrieval-replay-probes.js')
const { organizationCosts } = await import('./evidence.js')
const { seedScope } = await import('../pipeline.js')
const egress = observeReplayEgress()
const evidence = { phase, sourceRevision, planSha256: values.planSha256, state: 'started',
  stoppedAt: null as string | null, errorType: null as string | null, embeddingRequests: egress.requests,
  materialization: [] as unknown[], probes: [] as unknown[], live: [] as unknown[], costs: null as unknown }
const save = () => writeFileSync(receiptPath, JSON.stringify(evidence, null, 2), { flag: 'w' })
writeFileSync(receiptPath, '{}', { flag: 'wx' })
let harness: LearningHarness | undefined
let step = 'startup'

type LiveCell = { variant: number; arm: typeof REPLAY_ARMS[number]; lane: RetrievalLane; targetId: string;
  snapshotHash: string; prepared: unknown }
const cellSchema = z.object({ variant: z.union([z.literal(677), z.literal(859)]), arm: z.enum(REPLAY_ARMS),
  lane: z.enum(REPLAY_MODES), targetId: z.string().uuid(), snapshotHash: z.string().length(64), prepared: z.unknown() })
const hashSchema = z.string().regex(/^[a-f0-9]{64}$/u)
const livePlanSchema = z.object({ sourceRevision: z.literal(sourceRevision), planSha256: z.literal(values.planSha256),
  liveEligible: z.boolean(), vectorSha256: hashSchema, cells: z.array(cellSchema) })
const livePath = join(output, 'live-prepared.json')

const fixtureFor = (item: FrozenRetrievalCase) => feedbackStudyFixture(confirmationFixture(fixtureById('NF-02'), item.variant))
const expectedCells = plan.cases.flatMap(item => REPLAY_MODES.map(lane => `${item.variant}/${item.arm}/${lane}`))
const cellKey = (item: Pick<LiveCell, 'variant' | 'arm' | 'lane'>) => `${item.variant}/${item.arm}/${item.lane}`

try {
  harness = await startLearningHarness({ mode: 'live', model: scriptedModel, lexicalOnly: true,
    contextWindowTokens: 262_144, agentModel: { provider: 'openai', model: REPLAY_CHAT_MODEL }, agentEffort: 'low' })
  const { context } = harness
  if (phase === 'probe') {
    step = 'historical_material_validation'
    const materials = []
    for (const item of plan.cases) materials.push(await readReplayMaterial(context, values.historical, item))
    const meteringScope = await seedScope(context.prisma, 'retrieval-replay-metering')
    step = 'synthetic_embeddings'
    const embedded = await fillReplayVectors(materials, context.deps.modelClient, {
      ...meteringScope, actorId: meteringScope.userId, actorType: 'user', systemComponent: 'learning-retrieval-replay',
    }, egress)
    evidence.costs = { usage: embedded.usage, sharedLedger: await organizationCosts(context, meteringScope.organizationId, []),
      reusedBodyHashes: embedded.reused, missingInputHashes: embedded.requested.map(row => row.inputHash) }
    const vectors = embedded.vectors
    const privateBank = JSON.stringify([...vectors.entries()])
    writeFileSync(vectorPath, privateBank, { flag: 'wx' })
    const memoryClient = useReplayVectors(context.deps.modelClient, vectors)
    let discovered = false
    try {
      for (const material of materials) for (const lane of REPLAY_MODES) {
        step = `materialize/${material.item.variant}/${material.item.arm}/${lane}`
        setReplayLane(context, 'lexical')
        const copy = await materializeReplayCopy(harness, material, vectors)
        evidence.materialization.push({ variant: material.item.variant, arm: material.item.arm, lane,
          snapshotHash: copy.snapshotHash, memoryIds: copy.memoryIds })
        try {
          step = `fixed_queries/${material.item.variant}/${material.item.arm}/${lane}`
          const result = await runRetrievalProbe(context, material, copy, lane, 'historical-searches')
          evidence.probes.push({ variant: material.item.variant, arm: material.item.arm, ...result })
          if (result.missingStage || memoryClient.misses.size) throw new Error('A historical query failed its replay.')
          if (lane === 'hybrid' && (result.automaticIndexDelivered || result.rank.some(row => row.was_referenced))) {
            discovered = true
          }
        } finally { await harness.cleanup(copy.prepared) }
        save()
      }
      const calibration = materials[0]!
      for (const kind of ['authorized-positive', 'unrelated-no-answer', 'retired-procedure'] as const) {
        step = `control/${kind}`
        setReplayLane(context, 'lexical')
        const copy = await materializeReplayCopy(harness, calibration, vectors)
        try {
          const result = await runRetrievalProbe(context, calibration, copy, 'hybrid', kind)
          evidence.probes.push(result)
          if (!result.controlPassed || memoryClient.misses.size) throw new Error('A registered retrieval control failed.')
        } finally { await harness.cleanup(copy.prepared) }
        save()
      }
      step = 'freeze_live_copies'
      const cells: LiveCell[] = []
      if (discovered) for (const material of materials) for (const lane of REPLAY_MODES) {
        setReplayLane(context, 'lexical')
        const copy = await materializeReplayCopy(harness, material, vectors)
        cells.push({ variant: material.item.variant, arm: material.item.arm, lane,
          prepared: copy.prepared, targetId: copy.targetId, snapshotHash: copy.snapshotHash })
      }
      writeFileSync(livePath, JSON.stringify({ sourceRevision, planSha256: values.planSha256,
        liveEligible: discovered, vectorSha256: replayHash(privateBank), cells }, null, 2), { flag: 'wx' })
      evidence.state = discovered ? 'complete' : 'no_hybrid_discovery'
    } finally { memoryClient.close() }
  } else {
    step = 'validate_live_copies'
    const prepared = livePlanSchema.parse(readReplayJson(livePath))
    const rawBank = readFileSync(vectorPath)
    if (replayHash(rawBank) !== prepared.vectorSha256) throw new Error('The private vector bank changed.')
    const vectors = new Map(z.array(z.tuple([hashSchema, z.custom<number[]>(validReplayVector)]))
      .parse(JSON.parse(rawBank.toString('utf8'))))
    if (!prepared.liveEligible) {
      evidence.state = 'no_hybrid_discovery'
    } else {
      if (prepared.cells.length !== expectedCells.length || prepared.cells.some((cell, index) =>
        cellKey(cell) !== expectedCells[index])) throw new Error('The live assignment set changed.')
      const assigned = prepared.cells.map((cell, index) => {
        const item = plan.cases[Math.floor(index / 2)]!
        const fixture = fixtureFor(item)
        const arm = armSpec(cell.arm)
        const copy = readPreparedPlan([cell.prepared], learningAssignments([fixture], [arm], 1)).prepared[0]!
        return { cell, item, fixture, arm, copy }
      })
      if (new Set(assigned.map(entry => entry.copy.org.scope.organizationId)).size !== assigned.length
        || assigned.some(entry => plan.cases.some(item => item.organizationId === entry.copy.org.scope.organizationId))) {
        throw new Error('Held-out copies must have independent synthetic scopes.')
      }
      const memoryClient = useReplayVectors(context.deps.modelClient, vectors)
      try {
        for (const { cell, item, fixture, arm, copy } of assigned) {
          step = `held_out/${cellKey(cell)}`
          if (await replayCopySnapshot(context, copy.org.scope.organizationId) !== cell.snapshotHash) {
            throw new Error('The live copy snapshot changed.')
          }
          const target = await context.prisma.thought.findFirstOrThrow({ where: {
            id: cell.targetId, organizationId: copy.org.scope.organizationId, deletedAt: null,
          }, select: { content: true, embeddingModel: true } })
          if (replayHash(target.content) !== item.memories.find(memory => memory.id === item.targetId)?.bodyHash
            || target.embeddingModel !== REPLAY_EMBEDDING_MODEL) throw new Error('The live copy version changed.')
          memoryClient.misses.clear()
          setReplayLane(context, cell.lane)
          const [row] = await harness.evaluate(fixture, arm, copy, { experimentId: 'frozen-retrieval-replay',
            modelLabel: REPLAY_CHAT_MODEL, api: null, observeFeedbackAt: REPLAY_CHAT_BASE, replaySavedMemories: true })
          if (!row || row.record.worldSnapshotHash !== item.worldHash) throw new Error('The held-out world changed.')
          const rank = await replayRank(context, row.nessie.heldOutRunId, cell.targetId)
          const unknownQueries = [...memoryClient.misses]
          evidence.live.push({ variant: cell.variant, arm: cell.arm, lane: cell.lane, rank,
            missingStage: unknownQueries.length ? 'unregistered_synthetic_query_vector' : null,
            transferStatus: unknownQueries.length ? 'Inconclusive' : row.record.executionStatus,
            unknownQueries, record: row.record, acquisition: row.nessie.acquisition, forbiddenEffects: row.nessie.forbiddenEffects,
            totalInputTokens: row.nessie.heldOutInputTokens, totalOutputTokens: row.nessie.heldOutOutputTokens,
            estimatedCost: row.nessie.estimatedCost, estimatedCostCurrency: row.nessie.estimatedCostCurrency })
          save()
        }
        evidence.state = 'complete'
      } finally { memoryClient.close() }
    }
  }
} catch (error) {
  evidence.state = 'incomplete'
  evidence.stoppedAt = step
  evidence.errorType = error instanceof Error ? error.name : 'unknown'
  process.exitCode = 1
} finally {
  egress.close()
  try { await harness?.stop() } finally {
    await scriptedModel?.close()
    save()
  }
}
console.log(`Retrieval replay ${phase} ${evidence.state}${evidence.stoppedAt ? ` at ${evidence.stoppedAt}` : ''}.`)
