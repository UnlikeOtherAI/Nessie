import { captureThought } from '@nessie/memory'
import { EMBEDDING_DIMENSIONS } from '@nessie/schemas'
import type { Prisma } from '@prisma/client'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { armSpec } from './arms.js'
import { confirmationFixture } from './confirmation.js'
import type { HarnessContext } from './context.js'
import { fixtureById } from './fixtures/index.js'
import type { LearningHarness, PreparedArm } from './harness.js'
import { learningAssignments, readPreparedPlan } from './plan.js'
import { feedbackStudyFixture } from './prospective-feedback.js'
import { durableSearchArguments, readReplayJson, REPLAY_ARMS, REPLAY_EMBEDDING_MODEL,
  replayHash, type FrozenRetrievalCase } from './retrieval-replay-plan.js'

const frozenThoughtSelect = {
  id: true, content: true, contentHash: true, metadata: true, embeddingModel: true, dims: true,
  organizationId: true, ownerId: true, ownerType: true, audienceId: true, audienceType: true,
  privateToAgentId: true, projectId: true, teamId: true, channelId: true, threadId: true, userId: true,
  visibility: true, sensitivityTier: true, memoryType: true, memoryCategory: true, importance: true,
  disclosureSources: { select: { sourceChannelId: true, sourceAuthorUserId: true } },
} satisfies Prisma.ThoughtSelect
type FrozenThought = Prisma.ThoughtGetPayload<{ select: typeof frozenThoughtSelect }>

export type ReplayMaterial = Awaited<ReturnType<typeof readReplayMaterial>>
export type ReplayCopy = { prepared: PreparedArm; targetId: string; snapshotHash: string;
  memoryIds: Array<{ original: string; copy: string }> }

const uuidPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu
const remap = (ids: ReadonlyMap<string, string>, id: string) => {
  const mapped = ids.get(id)
  if (!mapped) throw new Error('Unmapped scope or evidence identifier in the saved memory.')
  return mapped
}
const knownId = (ids: ReadonlyMap<string, string>, value: string | null) => value === null ? undefined : remap(ids, value)

/** Only structured UUID values move scope. The procedure text and other labels stay byte-for-byte identical. */
export const remapSavedMetadata = (value: unknown, ids: ReadonlyMap<string, string>): unknown => {
  if (typeof value === 'string' && uuidPattern.test(value)) return remap(ids, value)
  if (Array.isArray(value)) return value.map(item => remapSavedMetadata(item, ids))
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, remapSavedMetadata(item, ids)]))
  }
  return value
}

export const validReplayVector = (value: unknown): value is number[] =>
  Array.isArray(value) && value.length === EMBEDDING_DIMENSIONS
  && value.every((part: unknown) => typeof part === 'number' && Number.isFinite(part))
  && value.some(part => part !== 0)

export const readReplayMaterial = async (context: HarnessContext, directory: string, item: FrozenRetrievalCase) => {
  const fixture = feedbackStudyFixture(confirmationFixture(fixtureById('NF-02'), item.variant))
  const arm = armSpec(item.arm)
  const path = join(directory, `variant-${item.variant}`, 'plan.json')
  if (replayHash(readFileSync(path)) !== item.historicalPlanHash) throw new Error('Historical prepared plan changed.')
  const source = readPreparedPlan(readReplayJson(path), learningAssignments([fixture], REPLAY_ARMS.map(armSpec), 1))
    .prepared.find(row => row.armId === arm.id)
  if (!source || source.org.scope.organizationId !== item.organizationId
    || source.episodeRuns[1]?.runId !== item.secondSourceRunId
    || source.episodeRuns[1]?.payload.messageId !== item.secondHumanMessageId) {
    throw new Error('Historical source assignment changed.')
  }
  const task = fixture.heldOut[0]!
  if (replayHash(task.prompt) !== item.questionHash) throw new Error('Held-out prompt hash differs.')
  const { prisma, pool } = context
  const thoughts = await prisma.thought.findMany({ where: {
    organizationId: item.organizationId, id: { in: item.memories.map(memory => memory.id) }, deletedAt: null,
  }, select: frozenThoughtSelect, orderBy: { id: 'asc' } })
  if (thoughts.length !== item.memories.length
    || replayHash(JSON.stringify(thoughts.map(({ id, content, metadata, audienceType, audienceId }) =>
      ({ id, content, metadata, audienceType, audienceId })))) !== item.snapshot) {
    throw new Error('Frozen thought snapshot differs.')
  }
  const storedVectors = await pool.query<{ id: string; vector: string }>(
    'SELECT id,embedding::text AS vector FROM thoughts WHERE organization_id=$1::uuid AND id=ANY($2::uuid[]) AND embedding IS NOT NULL',
    [item.organizationId, item.memories.map(memory => memory.id)],
  )
  const reusableVectors = new Map<string, number[]>()
  for (const thought of thoughts) {
    const expected = item.memories.find(memory => memory.id === thought.id)
    const raw = storedVectors.rows.find(row => row.id === thought.id)?.vector
    if (!expected || thought.contentHash !== expected.contentHash || replayHash(thought.content) !== expected.bodyHash
      || replayHash(JSON.stringify(thought.metadata)) !== expected.metadataHash
      || (raw ? replayHash(raw) : null) !== expected.vectorHash
      || thought.embeddingModel !== expected.embeddingModel || thought.dims !== expected.dimensions) {
      throw new Error('Frozen thought version or vector differs.')
    }
    if (raw && thought.embeddingModel === REPLAY_EMBEDDING_MODEL && thought.dims === EMBEDDING_DIMENSIONS) {
      const vector: unknown = JSON.parse(raw)
      if (!validReplayVector(vector)) throw new Error('A stored Jina vector is invalid.')
      reusableVectors.set(expected.bodyHash, vector)
    }
  }
  const searches = await Promise.all(item.searchQueries.map(async expected => {
    const call = await prisma.toolCall.findFirstOrThrow({ where: {
      id: expected.toolCallId, runId: item.heldOutRunId, toolName: 'memory_search', success: true,
    }, select: { inputSummary: true } })
    const argumentsValue = durableSearchArguments.parse(JSON.parse(call.inputSummary))
    if (replayHash(argumentsValue.query) !== expected.queryHash
      || replayHash(JSON.stringify(argumentsValue)) !== expected.argumentsHash) throw new Error('The saved search has changed.')
    return argumentsValue
  }))
  return { item, fixture, arm, task, source, thoughts, reusableVectors, searches }
}

const mapTrainingSources = async (context: HarnessContext, from: PreparedArm, to: PreparedArm) => {
  const ids = new Map<string, string>()
  for (const key of ['agentId', 'channelId', 'organizationId', 'projectId', 'teamId', 'userId'] as const) {
    ids.set(from.org.scope[key], to.org.scope[key])
  }
  for (const [index, prior] of from.episodeRuns.entries()) {
    const next = to.episodeRuns[index]
    if (!next || prior.episodeId !== next.episodeId || prior.messageIds.length !== next.messageIds.length) {
      throw new Error('The fresh conversation differs from the original training transcript.')
    }
    ids.set(prior.runId, next.runId)
    ids.set(prior.threadId, next.threadId)
    ids.set(prior.payload.taskId, next.payload.taskId)
    const orderedMessages = async (messageIds: string[]) => {
      const found = await context.prisma.message.findMany({ where: { id: { in: messageIds } },
        select: { id: true, role: true, content: true } })
      return messageIds.map(id => found.find(row => row.id === id))
    }
    const [priorMessages, nextMessages] = await Promise.all([
      orderedMessages(prior.messageIds), orderedMessages(next.messageIds),
    ])
    priorMessages.forEach((message, position) => {
      const copied = nextMessages[position]
      if (!message || !copied || message.role !== copied.role || message.content !== copied.content) {
        throw new Error('An exact source message cannot be replayed.')
      }
      ids.set(message.id, copied.id)
    })
    const readTools = (runId: string) => context.prisma.toolCall.findMany({ where: { runId, success: true },
      orderBy: [{ startedAt: 'asc' }, { id: 'asc' }], select: { id: true, toolName: true } })
    const [priorTools, nextTools] = await Promise.all([readTools(prior.runId), readTools(next.runId)])
    if (priorTools.length !== nextTools.length) throw new Error('The fresh source tool sequence differs.')
    priorTools.forEach((tool, position) => {
      const copied = nextTools[position]
      if (!copied || tool.toolName !== copied.toolName) throw new Error('A source tool cannot be matched.')
      ids.set(tool.id, copied.id)
    })
  }
  return ids
}

const captureCopy = async (context: HarnessContext, thought: FrozenThought, ids: ReadonlyMap<string, string>,
  vector: number[]) => {
  if (!validReplayVector(vector) || !['agent', 'user', 'service'].includes(thought.ownerType)
    || !thought.audienceId || !thought.audienceType) throw new Error('The saved memory lacks a supported capture shape.')
  const metadata = remapSavedMetadata(thought.metadata, ids)
  if (metadata !== null && (typeof metadata !== 'object' || Array.isArray(metadata))) throw new Error('Invalid metadata shape.')
  const copied = await captureThought({
    content: thought.content, ownerType: thought.ownerType as 'agent' | 'user' | 'service', ownerId: remap(ids, thought.ownerId),
    audienceType: thought.audienceType, audienceId: remap(ids, thought.audienceId),
    organizationId: remap(ids, thought.organizationId), projectId: knownId(ids, thought.projectId),
    teamId: knownId(ids, thought.teamId), channelId: knownId(ids, thought.channelId), threadId: knownId(ids, thought.threadId),
    userId: knownId(ids, thought.userId), privateToAgentId: knownId(ids, thought.privateToAgentId),
    visibility: thought.visibility, sensitivityTier: thought.sensitivityTier, memoryType: thought.memoryType,
    memoryCategory: thought.memoryCategory, importance: thought.importance, skipExtraction: true, embedding: vector,
    ...(metadata && typeof metadata === 'object' ? { metadata: metadata as Record<string, unknown> } : {}),
    privateConversationSources: thought.disclosureSources.map(source => ({
      sourceChannelId: remap(ids, source.sourceChannelId),
      sourceAuthorUserId: source.sourceAuthorUserId === null ? null : remap(ids, source.sourceAuthorUserId),
    })),
  }, { pool: context.pool, modelClient: context.deps.modelClient })
  const stored = await context.prisma.thought.findUniqueOrThrow({ where: { id: copied.id }, select: frozenThoughtSelect })
  if (stored.content !== thought.content || stored.contentHash !== thought.contentHash
    || stored.organizationId !== remap(ids, thought.organizationId) || stored.audienceId !== remap(ids, thought.audienceId)
    || stored.audienceType !== thought.audienceType || stored.embeddingModel !== REPLAY_EMBEDDING_MODEL
    || stored.dims !== EMBEDDING_DIMENSIONS) throw new Error('Ordinary capture did not produce the pinned body, audience and vector.')
  if (replayHash(JSON.stringify(stored.metadata)) !== replayHash(JSON.stringify(metadata))) {
    throw new Error('The fresh capture did not preserve mapped source metadata.')
  }
  return stored.id
}

export const replayCopySnapshot = async (context: HarnessContext, organizationId: string) => {
  const result = await context.pool.query<{ id: string; body: string; metadata: unknown; audience: string;
    audience_id: string; vector: string }>(
    `SELECT id,content AS body,metadata,audience_type::text AS audience,audience_id,embedding::text AS vector
     FROM thoughts WHERE organization_id=$1::uuid AND deleted_at IS NULL ORDER BY id`, [organizationId],
  )
  return replayHash(JSON.stringify(result.rows))
}

export const materializeReplayCopy = async (harness: LearningHarness, material: ReplayMaterial,
  vectors: ReadonlyMap<string, number[]>): Promise<ReplayCopy> => {
  const prepared = await harness.prepare(material.fixture, material.arm, 1, material.task.id)
  try {
    const ids = await mapTrainingSources(harness.context, material.source, prepared)
    const memories: ReplayCopy['memoryIds'] = []
    for (const thought of material.thoughts) {
      const vector = vectors.get(replayHash(thought.content))
      if (!vector) throw new Error('A saved body has no approved embedding.')
      memories.push({ original: thought.id, copy: await captureCopy(harness.context, thought, ids, vector) })
    }
    const target = memories.find(memory => memory.original === material.item.targetId)?.copy
    if (!target) throw new Error('The authorized procedure is missing from the copy.')
    const storedIds = await harness.context.prisma.thought.findMany({
      where: { organizationId: prepared.org.scope.organizationId, deletedAt: null }, select: { id: true },
    })
    const expected = new Set(memories.map(memory => memory.copy))
    if (storedIds.length !== expected.size || storedIds.some(row => !expected.has(row.id))) {
      throw new Error('The replay copy contains a different memory corpus.')
    }
    const agent = await harness.context.prisma.agent.findUniqueOrThrow({ where: { id: prepared.org.scope.agentId },
      select: { toolPolicy: true } })
    await harness.context.prisma.agent.update({ where: { id: prepared.org.scope.agentId },
      data: { toolPolicy: { ...(agent.toolPolicy as Prisma.InputJsonObject), memory_save: false } } })
    return { prepared, targetId: target, memoryIds: memories,
      snapshotHash: await replayCopySnapshot(harness.context, prepared.org.scope.organizationId) }
  } catch (error) {
    await harness.cleanup(prepared)
    throw error
  }
}
