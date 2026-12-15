import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import type { PrismaClient } from '@prisma/client'
import { loadConfig } from '@nessie/config'
import { captureThought, captureUserMessageMemory } from '@nessie/memory'
import { createModelClient } from '@nessie/runtime'
import type { Pool } from 'pg'
import { K16_MEMORY_ONLY } from './k16-memory-only-bank.js'

const EMBEDDING_BASE = 'https://ledger.unlikeotherai.com/v1/jina'
const EMBEDDING_MODEL = 'jina-embeddings-v3'

type HistoricRecord = {
  channelId: string
  messageId: string
  threadId: string
  projectId: string
  sourceAudience: 'dm' | 'channel'
}

export const seedK16MemoryOnly = async (input: {
  db: PrismaClient
  pool: Pool
  organizationId: string
  teamId: string
  userId: string
  original: HistoricRecord
  summary: HistoricRecord
}) => {
  assert.equal(process.env.K16_MAXIS_LEASE, 'held')
  assert.notEqual(process.env.K16_PREFLIGHT, '1')
  const config = loadConfig()
  const embedding = config.embedding
  assert.ok(embedding)
  assert.equal(embedding.baseUrl, EMBEDDING_BASE, 'Use only the approved synthetic embedding route')
  assert.equal(embedding.modelName, EMBEDDING_MODEL)
  assert.ok(embedding.apiKey, 'The shared fixture embedding credential is unavailable')
  const client = createModelClient(config.model, { embedding, systemComponent: 'k16-memory-only-seed' })
  const recorded: Array<{ status: number; inputHash: string }> = []
  const nativeFetch = globalThis.fetch
  const texts = new Set<string>([K16_MEMORY_ONLY.original, K16_MEMORY_ONLY.summary])
  globalThis.fetch = async (resource, init) => {
    const request = new Request(resource, init)
    assert.equal(request.url, EMBEDDING_BASE + '/embeddings')
    assert.equal(request.method, 'POST')
    const body = JSON.parse(await request.clone().text()) as { input: string | string[]; model?: string }
    assert.equal(body.model, EMBEDDING_MODEL)
    const items = Array.isArray(body.input) ? body.input : [body.input]
    assert.equal(items.length, 1, 'Fixture seed expects one synthetic passage per embedding request')
    assert.ok(texts.has(items[0]!))
    const response = await nativeFetch(request, { redirect: 'error' })
    recorded.push({ status: response.status, inputHash: createHash('sha256').update(items[0]!).digest('hex') })
    assert.ok(response.ok, 'The approved embedding request did not succeed')
    return response
  }
  const common = (source: HistoricRecord) => ({
    channelId: source.channelId, threadId: source.threadId, projectId: source.projectId,
    organizationId: input.organizationId, teamId: input.teamId, userId: input.userId,
    actorId: input.userId, actorType: 'user' as const,
    privateConversationSources: [{ sourceChannelId: source.channelId, sourceAuthorUserId: input.userId }],
  })
  try {
    const original = await captureUserMessageMemory({
      ...common(input.original), content: K16_MEMORY_ONLY.original, memoryOrigin: 'user_authored_team_message',
      messageId: input.original.messageId, sourceAudience: input.original.sourceAudience,
    }, { pool: input.pool, modelClient: client })

    // No active caller emits this summary origin. Recreate the persisted historical shape with the
    // shared writer and a frozen synthetic summary, without generating metadata or reasoning.
    const summary = await captureThought({
      ...common(input.summary), content: K16_MEMORY_ONLY.summary, skipExtraction: true,
      ownerType: 'user', ownerId: input.userId, audienceType: 'user', audienceId: input.userId, visibility: 'private',
      metadata: { memory_origin: 'user_conversation_summary', source_audience: input.summary.sourceAudience,
        source_message_id: input.summary.messageId, source_channel_id: input.summary.channelId,
        source_thread_id: input.summary.threadId },
    }, { pool: input.pool, modelClient: client })

    assert.equal(recorded.length, 2, 'Both historical fixture rows must use the live synthetic embedding route')
    assert.ok(!original.embeddingFailed && !summary.embeddingFailed)
    assert.ok(!original.isDuplicate && !summary.isDuplicate)
    const ids = [summary.id, original.id]
    const stored = await input.db.thought.findMany({ where: { id: { in: ids } },
      select: { id: true, ownerId: true, ownerType: true, audienceId: true, audienceType: true,
        visibility: true, metadata: true, embeddingModel: true, dims: true, contentHash: true,
        disclosureSources: { select: { sourceChannelId: true, sourceAuthorUserId: true } } } })
    assert.equal(stored.length, 2)
    for (const [saved, source, kind] of [
      [original, input.original, 'user_authored_team_message'], [summary, input.summary, 'user_conversation_summary'],
    ] as const) {
      const row = stored.find(thought => thought.id === saved.id)
      assert.ok(row)
      assert.deepEqual([row.ownerId, row.ownerType, row.audienceId, row.audienceType, row.visibility],
        [input.userId, 'user', input.userId, 'user', 'private'])
      assert.deepEqual(row.disclosureSources, common(source).privateConversationSources)
      assert.equal(row.embeddingModel, EMBEDDING_MODEL)
      assert.equal(row.dims, 1024)
      const metadata = row.metadata as Record<string, unknown>
      assert.deepEqual(
        [metadata.memory_origin, metadata.source_message_id, metadata.source_thread_id,
          metadata.source_channel_id, metadata.source_audience],
        [kind, source.messageId, source.threadId, source.channelId, source.sourceAudience],
      )
      assert.equal(row.contentHash, saved.contentHash)
    }
    return { original, summary, stored, embedding: recorded }
  } finally {
    globalThis.fetch = nativeFetch
    client.close()
  }
}
