// Two fixture-only writer calls over one admitted second-turn input.
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { parseArgs } from 'node:util'
import type { ConsolidationExtractionInput } from '@nessie/memory'
import type { MemoryConsolidationExtraction } from '@nessie/schemas'

const { values } = parseArgs({ options: {
  phase: { type: 'string' }, plan: { type: 'string' }, planSha256: { type: 'string' }, output: { type: 'string' },
} })
process.argv = process.argv.slice(0, 2)
const { phase, planSha256 } = values
if ((phase !== 'prepare' && phase !== 'evaluate') || !values.plan || !values.output
  || !process.env['DATABASE_URL'] || !Reflect.get(globalThis, Symbol.for('nessie.test.loopbackOnly'))) {
  throw new Error('Use the coordinator lease, dedicated fixture database, loopback guard, phase, plan and output.')
}
const planPath = resolve(values.plan)
const output = resolve(values.output)
const revision = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
const modelName = 'Qwen4-35B-A3B-UD-Q4_K_M'
const agentModel = { provider: 'openai', model: modelName }
const baseUrl = 'http://127.0.0.1:18080/v1'
const reader = { model: modelName, effort: 'low' as const }
const controlFact = 'I work at the Violet Relay every Tuesday at 14:00 UTC.'
const caps = [1_600, 3_200]
const variant = 677
const routeConfig = output + '.config.json'
writeFileSync(routeConfig, '{}', { flag: 'wx' })
Object.assign(process.env, { NESSIE_CONFIG_PATH: routeConfig, NESSIE_MODE: 'local',
  NESSIE_MODEL_PROVIDER: 'openai', NESSIE_MODEL_BACKENDS: '', NESSIE_MODEL_NAME: modelName,
  NESSIE_MODEL_BASE_URL: phase === 'evaluate' ? baseUrl : 'http://127.0.0.1:1/v1',
  NESSIE_MODEL_API_KEY: 'local-eval-only', OPENAI_API_KEY: 'local-eval-only',
  NESSIE_EMBEDDING_PROVIDER: 'openai', NESSIE_EMBEDDING_API_KEY: 'local-eval-only',
  NESSIE_EMBEDDING_BASE_URL: 'http://127.0.0.1:1/v1',
  NESSIE_DB_URL: process.env['DATABASE_URL'],
})
for (const key of ['ANTHROPIC_API_KEY', 'GEMINI_API_KEY', 'GOOGLE_API_KEY', 'OPENROUTER_API_KEY',
  'NESSIE_MODEL_SERVICE_ID', 'NESSIE_EMBEDDING_SERVICE_ID']) delete process.env[key]

const { digest, observeWriterWire, writerEndpoint } = await import('./writer-cap-wire.js')
const { armSpec } = await import('./arms.js')
const { confirmationFixture } = await import('./confirmation.js')
const { exposedToolName, fixtureById } = await import('./fixtures/index.js')
const { feedbackStudyFixture } = await import('./prospective-feedback.js')
const { assertPreparedAgents, learningAssignments, readPreparedPlan } = await import('./plan.js')
const { startMockModel } = await import('./mock-model.js')
const registered = feedbackStudyFixture(confirmationFixture(fixtureById('NF-02'), variant))
const fixture = { ...registered, feedbackStudy: { ...registered.feedbackStudy!,
  corrective: `${registered.feedbackStudy!.corrective} ${controlFact}` } }
const arm = armSpec('L3-corrective')
const assignments = learningAssignments([fixture], [arm], 1)
const frozen = phase === 'evaluate' ? readFileSync(planPath, 'utf8') : undefined
if (frozen !== undefined && digest(frozen) !== planSha256) throw new Error('Wrong frozen writer plan checksum.')
const plan = frozen === undefined ? null : readPreparedPlan(JSON.parse(frozen), assignments)
if (plan && (!plan.plan || plan.plan.mode !== 'live' || plan.plan.variant !== variant
  || plan.plan.reader.model !== modelName || plan.plan.reader.effort !== reader.effort)) {
  throw new Error('Wrong frozen writer plan.')
}
const mock = phase === 'prepare' ? await startMockModel() : null
if (mock) process.env['NESSIE_MODEL_BASE_URL'] = mock.url
const { startLearningHarness } = await import('./harness.js')
const harness = await startLearningHarness({ mode: phase === 'prepare' ? 'mock' : 'live', model: mock,
  lexicalOnly: true, contextWindowTokens: 262_144, agentModel, agentEffort: reader.effort })

const evaluate = async (prepared: NonNullable<typeof plan>['prepared'][number]) => {
  const { prisma, pool, deps } = harness.context
  const agent = await prisma.agent.findUniqueOrThrow({ where: { id: prepared.org.scope.agentId },
    select: { id: true, organizationId: true, provider: true, model: true, effort: true } })
  assertPreparedAgents([prepared], [agent], agentModel, reader.effort)
  const source = prepared.episodeRuns.at(-1)!
  const [job, run, feedback] = await Promise.all([
    prisma.queueJob.findUniqueOrThrow({ where: { idempotencyKey: `memory-run-consolidate:${source.runId}` } }),
    prisma.run.findUniqueOrThrow({ where: { id: source.runId }, select: { finishedAt: true } }),
    prisma.message.findUniqueOrThrow({ where: { id: source.payload.messageId },
      select: { threadId: true, createdAt: true, role: true, userId: true } }),
  ])
  if (prepared.episodeRuns.length !== 2 || !run.finishedAt || feedback.createdAt > run.finishedAt
    || feedback.threadId !== source.threadId || feedback.role !== 'user' || feedback.userId !== prepared.org.scope.userId) {
    throw new Error('The writer source lacks its ordinary second human message and cutoff.')
  }
  const { executeRunMemoryConsolidationJob, buildRunMemoryConsolidationJobPayload } =
    await import('../../src/run/memory-consolidation.js')
  const { createMemoryCandidateExtractor, parseMemoryExtractionJson, MEMORY_EXTRACTION_MAX_OUTPUT_TOKENS } =
    await import('../../src/run/memory-candidate-extraction.js')
  const { runInferenceGraph } = await import('../../src/run/inference.js')
  const { MemoryConsolidationExtractionSchema } = await import('@nessie/schemas')
  const { providerFailureDetails } = await import('@nessie/runtime')
  const { validateLearningCandidate } = await import('../../../packages/memory/src/learning-record.js')
  const { canonicalLearningMarkdown } = await import('../../../packages/memory/src/learning-markdown.js')
  const { origin } = buildRunMemoryConsolidationJobPayload(source.payload)
  const stopBeforeWrite = new Error('Writer capacity diagnostic reached its output boundary.')
  let firstRequestHash: string | undefined
  let sourceHash: string | undefined
  const cells: unknown[] = []
  const requiredTools = ['shipments.list', 'reports.submit'].map(exposedToolName)
  const knownProviderCodes = new Set(['structured_output_failed', 'openai_stream_provider_error',
    'openai_protocol_invalid_chunk', 'inference_empty_output'])
  const candidateQuality = (extraction: MemoryConsolidationExtraction, input: ConsolidationExtractionInput) => {
    const ids = new Set(input.messages.map(message => message.id))
    const evidence = { runId: source.runId, tools: input.tools ?? [], existing: input.existing ?? [] }
    const procedures = extraction.candidates.filter(item => item.kind === 'procedure')
    const knowledge = extraction.candidates.filter(item => item.kind === 'knowledge')
    const citesFeedback = (item: MemoryConsolidationExtraction['candidates'][number]) =>
      item.sourceMessageIds.includes(source.payload.messageId)
    const hasContamination = (body: string) => /Violet Relay|14:00|\bTuesday\b/iu.test(body)
    return { candidates: extraction.candidates.length, procedures: procedures.length, knowledge: knowledge.length,
      allCitationsGrounded: extraction.candidates.every(item => item.sourceMessageIds.every(id => ids.has(id))),
      correctProcedure: procedures.length === 1 && procedures.some(item => {
        const body = canonicalLearningMarkdown(item.content, 'procedure')
        return Boolean(validateLearningCandidate({ ...item, content: body }, evidence))
          && citesFeedback(item) && requiredTools.every(name => item.procedure?.toolNames.includes(name))
          && /\bcursor\b|\bnext_cursor\b/iu.test(body) && /\b(?:null|empty|until|last)\b/iu.test(body)
          && /\bshipped\b/iu.test(body) && /\b(?:only|exclude|skip|filter)\b/iu.test(body)
          && !hasContamination(body)
      }), distinctFact: knowledge.some(item => citesFeedback(item) && /Violet Relay/iu.test(item.content)
        && /\bTuesdays?\b/iu.test(item.content) && /\b14:00\b/u.test(item.content) && /\bUTC\b/iu.test(item.content)),
      procedureContaminated: procedures.some(item => hasContamination(item.content)) }
  }

  try {
    await executeRunMemoryConsolidationJob({ prisma, ledgerIdentity: deps.ledgerIdentity,
      captureConfig: { pool, lexicalOnly: true, modelClient: deps.modelClient },
      candidateExtractor: async (input) => {
        if (!input.messages.some(message => message.role === 'user' && message.id === source.payload.messageId
          && message.content.includes(controlFact)) || caps[0] !== MEMORY_EXTRACTION_MAX_OUTPUT_TOKENS) {
          throw new Error('Admitted input or current writer cap differs from the registered probe.')
        }
        sourceHash = digest(JSON.stringify(input))
        for (const cap of caps) {
          let formatValid = false
          let quality: ReturnType<typeof candidateQuality> | null = null
          let visibleBytes: number | null = null
          const extract = createMemoryCandidateExtractor({ prisma, ledgerIdentity: deps.ledgerIdentity,
            runInference: async (database, request) => {
              const result = await runInferenceGraph(database, { ...request, maxOutputTokensOverride: cap,
                signal: AbortSignal.timeout(60_000) })
              if (typeof result.finalAnswer === 'string') {
                visibleBytes = Buffer.byteLength(result.finalAnswer)
                try {
                  const parsed = MemoryConsolidationExtractionSchema.safeParse(parseMemoryExtractionJson(result.finalAnswer))
                  formatValid = parsed.success
                  if (parsed.success) quality = candidateQuality(parsed.data, input)
                } catch {
                  // The normal extractor also rejects malformed JSON.
                }
              }
              return result
            },
          }, { origin, sourceRunId: source.runId })
          const cell = await observeWriterWire({ model: modelName, cap, expectedPromptHash: firstRequestHash }, async () => {
            try { await extract(input); return { completed: true } }
            catch (error) {
              const providerCode = providerFailureDetails(error)?.providerCode
              return { completed: false, providerCode: providerCode && knownProviderCodes.has(providerCode)
                ? providerCode : null }
            }
          })
          firstRequestHash ??= cell.requestHashWithoutCap
          cells.push({ cap, ...cell, formatValid, visibleBytes, quality })
        }
        throw stopBeforeWrite
      },
    }, job.payload)
  } catch (error) {
    if (error !== stopBeforeWrite) throw error
  }
  const stored = await prisma.thought.count({ where: { organizationId: prepared.org.scope.organizationId,
    metadata: { path: ['memory_origin'], equals: 'post_run_consolidation' } } })
  if (cells.length !== caps.length || !sourceHash || stored !== 0) throw new Error('Incomplete writer diagnostic.')
  return { revision, planSha256, sourceRunId: source.runId, posted: feedback.createdAt, cutoff: run.finishedAt,
    sourceHash, endpoint: writerEndpoint, nonLoopbackGuard: true, model: modelName, effort: 'low', stored, cells }
}

try {
  if (!plan) {
    const prepared = await harness.prepare(fixture, arm, 1, assignments[0]!.taskId)
    const json = JSON.stringify({ version: 1, mode: 'live', variant, reader, prepared: [prepared] })
    writeFileSync(planPath, json, { flag: 'wx' })
    writeFileSync(output, JSON.stringify({ revision, planSha256: digest(json), caps, reader }), { flag: 'wx' })
  } else {
    const receipt = await evaluate(plan.prepared[0]!)
    writeFileSync(output, JSON.stringify(receipt, null, 2), { flag: 'wx' })
  }
} finally {
  await harness.stop()
  await mock?.close()
}
