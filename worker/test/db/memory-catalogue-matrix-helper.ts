import { randomUUID } from 'node:crypto'
import type { PrismaClient } from '@prisma/client'
import { EMBEDDING_DIMENSIONS } from '@nessie/schemas'
import type { Pool } from 'pg'

import { retrieveRunRecall } from '../../src/run/execute/memory.js'
import { askerPayload, devRoom, roomRun, vector, type Seed } from './memory-gating-fixture.js'
import { toolRun } from './memory-tool-fixture.js'

export const paraphraseVector = (): number[] => [0, 0, 1, ...Array<number>(EMBEDDING_DIMENSIONS - 3).fill(0)]
export const elsewhereVector = (): number[] => [0, 0, 0, 1, ...Array<number>(EMBEDDING_DIMENSIONS - 4).fill(0)]

export const insertMatrixThought = async (pool: Pool, s: Seed, input: {
  audience?: { id: string; type: 'channel' | 'organization' | 'project' | 'user' }
  content: string
  createdAt?: Date
  deletedAt?: Date | null
  embedding?: number[] | null
  metadata?: Record<string, unknown>
  ownerId?: string
  ownerType?: 'agent' | 'user'
  privateToAgentId?: string | null
  projectId?: string
  sourceAuthorId?: string
  sourceChannelId?: string
  teamId?: string
}): Promise<string> => {
  const id = randomUUID()
  const audience = input.audience ?? { id: s.devRoomId, type: 'channel' as const }
  const visibility = audience.type === 'user' ? 'private' : audience.type
  const vec = input.embedding === null ? null : `[${(input.embedding ?? vector()).join(',')}]`
  await pool.query(
    `INSERT INTO thoughts (
       id, content, content_hash, embedding, owner_id, owner_type,
       audience_type, audience_id, organization_id, project_id, team_id, visibility,
       sensitivity_tier, importance, metadata, embedding_model, dims, private_to_agent_id,
       created_at, updated_at, deleted_at
     ) VALUES (
       $1, $2, $3, $4::vector, $5, $6::"ThoughtOwnerType", $7::text::"ThoughtAudienceType", $8, $9, $10, $11,
       $12::text::"ThoughtVisibility", 'normal', 0.9, $13::jsonb, $14, $15, $16, $17, $17, $18
     )`,
    [
      id, input.content, `hash-${id}`, vec, input.ownerId ?? s.agentId, input.ownerType ?? 'agent',
      audience.type, audience.id, s.organizationId, input.projectId ?? s.projectId, input.teamId ?? s.teamId,
      visibility, JSON.stringify(input.metadata ?? {}), vec ? 'test-embedding' : null,
      vec ? EMBEDDING_DIMENSIONS : null, input.privateToAgentId ?? null,
      input.createdAt ?? new Date(), input.deletedAt ?? null,
    ],
  )
  await pool.query(
    `INSERT INTO thought_disclosure_sources (
       id, thought_id, organization_id, source_channel_id, source_author_user_id, created_at
     ) VALUES (gen_random_uuid(), $1, $2, $3, $4, now())`,
    [id, s.organizationId, input.sourceChannelId ?? s.devRoomId, input.sourceAuthorId ?? s.devId],
  )
  return id
}

export const recallForMatrix = async (prisma: PrismaClient, pool: Pool, s: Seed, userId: string, query: string,
  embedVec: number[] = vector()) => {
  const context = roomRun(s, devRoom(s), (await toolRun(prisma, pool, s, devRoom(s), { live: true, userId })).sink)
  return retrieveRunRecall(
    { prisma, searchConfig: { modelClient: { embed: async () => embedVec, embeddingModel: 'test-embedding' }, pool } } as never,
    { ...context, run: { ...context.run, modelContextWindowTokens: 200_000 } } as never,
    await askerPayload(prisma, s, userId) as never,
    query,
    { kind: 'local', organizationId: s.organizationId, userId },
  )
}
