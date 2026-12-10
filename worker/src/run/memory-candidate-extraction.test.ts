import assert from 'node:assert/strict'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'
import type { ConsolidationProgress } from '@nessie/memory'
import type { InvocationRecord } from '@nessie/runtime'
import { MemoryConsolidationInferenceOriginSchema, MemoryConsolidationExtractionSchema } from '@nessie/schemas'

import {
  createMemoryCandidateExtractor,
  parseMemoryExtractionJson,
  MEMORY_EXTRACTION_MAX_OUTPUT_TOKENS,
} from './memory-candidate-extraction.js'
import type { runInferenceGraph } from './inference.js'
import type { resolveUtilityModel } from './execute/utility-model.js'

const ids = Array.from(
  { length: 9 },
  (_, index) => `00000000-0000-4000-8000-0000000000${index + 10}`,
)
const origin = MemoryConsolidationInferenceOriginSchema.parse({
  actorId: ids[0],
  actorType: 'system',
  agentId: ids[0],
  agentKind: 'system',
  organizationId: ids[1],
  userId: ids[2],
  teamId: ids[3],
  projectId: ids[4],
  channelId: ids[5],
  threadId: ids[6],
  taskId: ids[7],
  runId: ids[8],
  requestId: `memory-consolidation:${ids[8]}`,
  systemComponent: 'memory-consolidation',
  toolCallId: `memory-consolidation:${ids[8]}:capture`,
})
const invocation: InvocationRecord = {
  invocationId: 'memory-extraction-invocation',
  latencyMs: 10,
  model: 'utility-model',
  operationType: 'chat',
  provider: 'openai',
  requestId: origin.requestId,
  usage: { inputTokens: 40, outputTokens: 20, totalTokens: 60 },
}

const extractionInput = {
  classify: false,
  messages: [{
    content: 'pls rember: spuštění zůstává jen pro pozvané 招待制です',
    id: '00000000-0000-4000-8000-000000000099',
    role: 'user' as const,
  }],
}

test('utility extraction is bounded, attributed, and metered before JSON is parsed', async () => {
  const order: string[] = []
  let signed = false
  let inferenceInput: Parameters<typeof runInferenceGraph>[1] | undefined
  const prisma = { run: { findFirst: async ({ where }: { where: { id?: string } }) =>
      where.id ? { personalInferenceSnapshot: null } : null } } as unknown as PrismaClient
  const extractor = createMemoryCandidateExtractor({
    ledgerIdentity: {
      requestHeaders: async (attribution) => {
        signed = true
        assert.deepEqual(attribution, origin)
        return { 'X-Nessie-Context': 'signed' }
      },
    },
    prisma,
    recordUsage: (async (_prisma, input) => {
      order.push('meter')
      assert.deepEqual(input.attribution, origin)
      assert.deepEqual(input.invocations, [invocation])
    }) as typeof import('@nessie/runtime').recordInferenceUsage,
    resolveUtility: (async (_prisma, target) => {
      // The source team's Low tier, never the source run's own model.
      assert.deepEqual(target, { organizationId: origin.organizationId, teamId: origin.teamId ?? null })
      return { effort: 'low', model: 'utility-model', provider: 'openai' }
    }) as typeof resolveUtilityModel,
    runInference: (async (_prisma, input) => {
      order.push('infer')
      inferenceInput = input
      await input.requestHeadersForProvider?.({
        apiKey: 'ledger-key',
        baseUrl: 'https://ledger.unlikeotherai.com/v1/openai',
        connectorKind: 'openai-compatible',
        model: 'utility-model',
        providerKey: 'openai',
      })
      return {
        correlationId: origin.requestId,
        finalAnswer: JSON.stringify({
          candidates: [{
            content: extractionInput.messages[0]!.content,
            importance: 0.84,
            memoryCategory: 'constraint',
            sourceMessageIds: [extractionInput.messages[0]!.id],
          }],
        }),
        invocations: [invocation],
        requestId: origin.requestId,
        status: 'completed',
        toolCalls: [],
        toolExecutionOwner: null,
      }
    }) as typeof runInferenceGraph,
  }, { origin, sourceRunId: origin.runId })

  const raw = await extractor(extractionInput)
  assert.deepEqual(order, ['infer', 'meter'])
  assert.equal(signed, true)
  assert.equal(inferenceInput?.maxOutputTokensOverride, MEMORY_EXTRACTION_MAX_OUTPUT_TOKENS)
  assert.equal(inferenceInput?.reasoningEffort, 'low')
  assert.deepEqual(inferenceInput?.responseFormat, { type: 'json_object' })
  assert.equal(inferenceInput?.tools, undefined)
  assert.equal(inferenceInput?.agent.model, 'utility-model')
  const prompt = JSON.parse(String(inferenceInput?.baseMessages[0]?.content)) as Record<string, unknown>
  assert.equal('task' in prompt, false, 'unproven task text never enters the inference')
  // Fixed instructions first, the conversation after: the first message is the
  // same on every call of its kind, so a provider caches it.
  assert.equal(inferenceInput?.baseMessages[0]?.role, 'system')
  assert.equal('messages' in prompt, false)
  assert.deepEqual(JSON.parse(String(inferenceInput?.baseMessages[1]?.content)),
    { messages: extractionInput.messages, tools: [], existing: [] })
  assert.deepEqual(raw, JSON.parse(JSON.stringify(raw)))
})

test('memory routing reads source before optional deployment inference and never mutates it', async () => {
  let inferenceInput: Parameters<typeof runInferenceGraph>[1] | undefined
  let sourcePinAccesses = 0
  const sourcePrisma = { run: { findFirst: async ({ where }: { where: { id?: string } }) =>
      where.id ? { personalInferenceSnapshot: null } : null } }
  const prisma = new Proxy(sourcePrisma as unknown as PrismaClient, {
    get(target, property, receiver) {
      if (property === 'run') sourcePinAccesses += 1
      return Reflect.get(target, property, receiver)
    },
  })
  const extractor = createMemoryCandidateExtractor({
    prisma,
    recordUsage: (async () => undefined) as typeof import('@nessie/runtime').recordInferenceUsage,
    resolveUtility: (async () => ({ effort: 'low', model: 'deployment-utility', provider: 'openai' })) as typeof resolveUtilityModel,
    runInference: (async (_prisma, input) => {
      inferenceInput = input
      return {
        correlationId: origin.requestId,
        finalAnswer: '{"candidates":[]}',
        invocations: [invocation],
        requestId: origin.requestId,
        status: 'completed',
        toolCalls: [],
        toolExecutionOwner: null,
      }
    }) as typeof runInferenceGraph,
  }, { origin, sourceRunId: origin.runId })

  await extractor(extractionInput)
  assert.notEqual(inferenceInput?.agent.provider, 'subscription/codex')
  assert.equal(inferenceInput?.subscription, undefined)
  assert.equal(sourcePinAccesses, 2, 'memory extraction reads source policy without changing its pin')
})

test('malformed completed output is refused once; provider failures still propagate for retry', async () => {
  const prisma = { run: { findFirst: async ({ where }: { where: { id?: string } }) =>
      where.id ? { personalInferenceSnapshot: null } : null } } as unknown as PrismaClient
  let metered = 0
  const progress: ConsolidationProgress[] = []
  const observe = (step: ConsolidationProgress) => progress.push(step)
  const malformed = createMemoryCandidateExtractor({
    prisma,
    recordUsage: (async () => { metered += 1 }) as typeof import('@nessie/runtime').recordInferenceUsage,
    resolveUtility: (async () => ({ effort: 'low', model: 'utility-model', provider: 'openai' })) as typeof resolveUtilityModel,
    runInference: (async () => ({
      correlationId: origin.requestId,
      finalAnswer: 'not json',
      invocations: [invocation],
      requestId: origin.requestId,
      status: 'completed',
      toolCalls: [],
      toolExecutionOwner: null,
    })) as typeof runInferenceGraph,
  }, { origin, sourceRunId: origin.runId, observe })
  assert.deepEqual(await malformed(extractionInput), { candidates: [] })
  assert.equal(metered, 1)
  assert.deepEqual(progress.map(step => step.code),
    ['checking_source', 'resolving_model', 'provider_call', 'metering', 'invalid_json'])
  progress.length = 0

  const providerFailure = createMemoryCandidateExtractor({
    prisma,
    recordUsage: (async () => { metered += 1 }) as typeof import('@nessie/runtime').recordInferenceUsage,
    resolveUtility: (async () => ({ effort: 'low', model: 'utility-model', provider: 'openai' })) as typeof resolveUtilityModel,
    runInference: (async () => { throw new Error('provider unavailable') }) as typeof runInferenceGraph,
  }, { origin, sourceRunId: origin.runId, observe })
  await assert.rejects(providerFailure(extractionInput), /provider unavailable/)
  assert.equal(metered, 1)
  assert.deepEqual(progress.map(step => step.code), ['checking_source', 'resolving_model', 'provider_call'])
})

test('a shared agent run is classified in the same one call; a private agent run is not', async () => {
  const prompts: string[] = []
  const extractor = createMemoryCandidateExtractor({
    prisma: { run: { findFirst: async ({ where }: { where: { id?: string } }) =>
      where.id ? { personalInferenceSnapshot: null } : null } } as unknown as PrismaClient,
    recordUsage: (async () => undefined) as unknown as typeof import('@nessie/runtime').recordInferenceUsage,
    resolveUtility: (async () => ({ effort: 'low', model: 'utility-model', provider: 'openai' })) as typeof resolveUtilityModel,
    runInference: (async (_prisma, input) => {
      prompts.push(String(input.baseMessages[0]?.content))
      return {
        correlationId: origin.requestId, finalAnswer: '{"candidates":[]}', invocations: [invocation],
        requestId: origin.requestId, status: 'completed', toolCalls: [], toolExecutionOwner: null,
      }
    }) as typeof runInferenceGraph,
  }, { origin, sourceRunId: origin.runId })

  await extractor({ ...extractionInput, classify: true })
  await extractor({ ...extractionInput, classify: true })
  await extractor({ ...extractionInput, classify: false })
  assert.equal(prompts.length, 3, 'one call each, never a second for classification')
  assert.equal(prompts[0], prompts[1], 'the fixed half is byte-identical across calls')
  assert.match(prompts[0] ?? '', /usableInFrontOfOthers/)
  assert.match(prompts[0] ?? '', /generalised/)
  assert.doesNotMatch(prompts[2] ?? '', /usableInFrontOfOthers|generalised|namesPrivate/)
})


test('pinned personal memory extraction omits deployment utility before reading messages', async () => {
  const prisma = { run: { findFirst: async () => ({ personalInferenceSnapshot: { version: 1 } }) } }
  const database = prisma as unknown as PrismaClient
  const extractor = createMemoryCandidateExtractor({ prisma: database,
    resolveUtility: async () => { throw new Error('Deployment utility must remain unused') },
    runInference: async () => { throw new Error('Deployment inference must remain unused') },
  }, { origin, sourceRunId: origin.runId })
  const privateInput = Object.create(extractionInput) as typeof extractionInput
  Object.defineProperty(privateInput, 'messages', { get: () => {
    throw new Error('Private messages must remain unread')
  } })
  assert.deepEqual(await extractor(privateInput), { candidates: [] })
})


test('paid current source cannot extract earlier personal history from the same actual thread', async () => {
  const queries: unknown[] = []
  const prisma = { run: { findFirst: async (query: { where: { id?: string; threadId?: string } }) => {
    queries.push(query)
    return query.where.id ? { personalInferenceSnapshot: null } : { personalInferenceSnapshot: { version: 1 } }
  } } } as unknown as PrismaClient
  const extractor = createMemoryCandidateExtractor({ prisma,
    resolveUtility: async () => { throw new Error('Paid utility must remain unused') },
    runInference: async () => { throw new Error('Paid private input client must remain unused') },
  }, { origin, sourceRunId: origin.runId })
  const privateInput = Object.create(extractionInput) as typeof extractionInput
  Object.defineProperty(privateInput, 'messages', { get: () => {
    throw new Error('Private history must remain unread')
  } })
  assert.deepEqual(await extractor(privateInput), { candidates: [] })
  assert.equal(queries.length, 1)
  assert.equal((queries[0] as { where: { threadId: string } }).where.threadId, origin.threadId)
})


test('one JSON fence from a local writer is formatting, while prose and multiple payloads stay invalid', () => {
  const json = '{"candidates":[]}'
  for (const output of [json, `\`\`\`json\n${json}\n\`\`\``, `\`\`\`\r\n${json}\r\n\`\`\``]) {
    assert.deepEqual(parseMemoryExtractionJson(output), { candidates: [] })
  }
  for (const output of [`Here is the answer: ${json}`, `\`\`\`json\n${json}\n\`\`\` trailing prose`,
    `\`\`\`json\n${json}\n\`\`\`\n\`\`\`json\n${json}\n\`\`\``, 'not JSON']) {
    assert.throws(() => parseMemoryExtractionJson(output), SyntaxError)
  }
})

test('unused blank document fields do not kill factual capture, while incomplete procedures still fail', () => {
  const fact = { kind: 'knowledge', content: 'Retry allowance is three.', importance: 0.5,
    sourceMessageIds: [ids[0]], descriptor: '', applicability: '  ', procedure: null,
    uncertainty: null, provenance: null, supersedes: null }
  const parsed = parseMemoryExtractionJson(JSON.stringify({ candidates: [fact] }))
  assert.ok(MemoryConsolidationExtractionSchema.safeParse(parsed).success)
  assert.deepEqual(parsed, { candidates: [{ kind: fact.kind, content: fact.content,
    importance: fact.importance, sourceMessageIds: fact.sourceMessageIds }] })
  const procedure = parseMemoryExtractionJson(JSON.stringify({ candidates: [{ ...fact, kind: 'procedure' }] }))
  assert.equal(MemoryConsolidationExtractionSchema.safeParse(procedure).success, false)
})
