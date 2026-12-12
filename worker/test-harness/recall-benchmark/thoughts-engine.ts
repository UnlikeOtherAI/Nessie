import { createHash, randomUUID } from 'node:crypto'

import { searchThoughtCandidatesInScopes } from '@nessie/retrieval'
import { EMBEDDING_DIMENSIONS } from '@nessie/schemas'
import type { Pool } from 'pg'

import { standingFactCandidates } from '../../src/run/execute/standing-facts.js'

import { vectorLiteral, type EmbeddingCache } from './embeddings.js'
import { memoryUuid as uuidOf } from './pack.js'
import type { BenchMemory, BenchQuery, EngineResult } from './types.js'

/**
 * Nessie's own thought store, searched the way automatic recall searches it:
 * the real `match_thoughts_in_scopes` function through `@nessie/retrieval`, at
 * the depth `recallMemories` asks for. The store is one room of one
 * organisation, so these results measure ranking within one authorized scope.
 */

/** `recallMemories` keeps this many and searches three times deeper (`CONTAINED_RECALL_DEPTH`). */
export const RECALL_KEPT = 5
export const RECALL_SEARCHED = 15
const NEAREST_DEPTH = 30
const EMBEDDING_MODEL = 'recall-benchmark'

type Column = { column_name: string; data_type: string; udt_name: string }

/** Inserts one row, filling every required column the caller did not name with a neutral value. */
const insertRow = async (pool: Pool, table: string, known: Record<string, unknown>): Promise<void> => {
  const required = (await pool.query(
    `SELECT column_name, data_type, udt_name FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = $1 AND is_nullable = 'NO' AND column_default IS NULL
       AND is_generated = 'NEVER'`, [table])).rows as Column[]
  const row = { ...known }
  for (const column of required) {
    if (column.column_name in row) continue
    row[column.column_name] = column.data_type.startsWith('timestamp') ? new Date()
      : column.udt_name === 'uuid' ? randomUUID()
        : column.udt_name === 'bool' ? false
          : ['int4', 'int8', 'float8', 'numeric'].includes(column.udt_name) ? 0
            : column.udt_name === 'jsonb' ? '{}' : `recall-benchmark-${randomUUID().slice(0, 8)}`
  }
  const names = Object.keys(row)
  await pool.query(`INSERT INTO "${table}" (${names.map(name => `"${name}"`).join(', ')})
    VALUES (${names.map((_, index) => `$${index + 1}`).join(', ')})`, names.map(name => row[name]))
}

type RoomScope = { agentId: string; roomId: string; organizationId: string; teamId: string; askerId: string }

/** Load the same ranked corpus into a benchmark room or a real synthetic reader's protected room. */
export async function seedThoughtRoom(db: Pick<Pool, 'query'>, cache: EmbeddingCache, memories: readonly BenchMemory[],
  scope: RoomScope, embeddingModel: string, idOf: (key: string) => string, byUuid: Map<string, string>): Promise<void> {
  for (let start = 0; start < memories.length; start += 200) {
    const batch = memories.slice(start, start + 200)
    // The values every row shares come first; each row then adds six of its own.
    const values: unknown[] = [scope.agentId, scope.roomId, scope.organizationId,
      embeddingModel, EMBEDDING_DIMENSIONS, scope.teamId]
    const rows = batch.map((memory) => {
      const id = idOf(memory.id)
      byUuid.set(id, memory.id)
      const at = values.length
      values.push(id, memory.text, createHash('sha256').update(memory.text).digest('hex'),
        vectorLiteral(cache.get('none', memory.text)),
        JSON.stringify({ kind: 'fact', ...(memory.about ? { about: memory.about } : {}),
          // As consolidation files a fact about its speaker (`memoryMetadata`).
          ...(memory.standing ? { kind: 'knowledge', subject: 'person', subject_user_id: scope.askerId } : {}) }),
        memory.ageDays)
      return `($${at + 1}::uuid, $${at + 2}, $${at + 3}, $${at + 4}::vector, $1, 'agent'::"ThoughtOwnerType",
        'channel'::"ThoughtAudienceType", $2::uuid, $3::uuid, $6::uuid, 'channel'::"ThoughtVisibility", 'normal', 0.5,
        $${at + 5}::jsonb, $4, $5::int, now() - make_interval(days => $${at + 6}::int),
        now() - make_interval(days => $${at + 6}::int))`
    })
    await db.query(`INSERT INTO thoughts (id, content, content_hash, embedding, owner_id, owner_type,
      audience_type, audience_id, organization_id, team_id, visibility, sensitivity_tier, importance, metadata,
      embedding_model, dims, created_at, updated_at) VALUES ${rows.join(',\n')}`, values)
  }
}

export class ThoughtsEngine {
  private readonly organizationId = randomUUID()
  private readonly teamId = randomUUID()
  private readonly roomId = randomUUID()
  private readonly agentId = randomUUID()
  /** The person every question is asked by, and every standing fact is about. */
  private readonly askerId = randomUUID()
  private readonly byUuid = new Map<string, string>()

  constructor(private readonly pool: Pool, private readonly cache: EmbeddingCache) {}

  async open(): Promise<void> {
    const projectId = randomUUID()
    await insertRow(this.pool, 'organizations', { id: this.organizationId, name: `recall-benchmark-${Date.now()}` })
    await insertRow(this.pool, 'projects', { id: projectId, organization_id: this.organizationId, name: 'Recall benchmark' })
    await insertRow(this.pool, 'teams', { id: this.teamId, project_id: projectId })
  }

  async close(): Promise<void> {
    await this.pool.query('DELETE FROM organizations WHERE id = $1::uuid', [this.organizationId])
  }

  async seed(memories: readonly BenchMemory[]): Promise<void> {
    await seedThoughtRoom(this.pool, this.cache, memories, { agentId: this.agentId, roomId: this.roomId,
      organizationId: this.organizationId, teamId: this.teamId, askerId: this.askerId }, EMBEDDING_MODEL, uuidOf, this.byUuid)
    // A bulk load leaves the planner with an empty table's statistics; production grows slowly enough to keep them.
    await this.pool.query('ANALYZE thoughts')
  }

  /** Takes memories out of every read, as `supersedeMemory` does, or puts them back. */
  async setRetired(memoryIds: readonly string[], retired: boolean): Promise<void> {
    await this.pool.query(`UPDATE thoughts SET deleted_at = ${retired ? 'now()' : 'NULL'}
      WHERE organization_id = $1::uuid AND id = ANY($2::uuid[])`, [this.organizationId, memoryIds.map(uuidOf)])
  }

  /**
   * The asking person's standing facts through the real keyed read
   * (`standingFactCandidates`), in the room the search searches, timed.
   */
  async standing(repeats = 15): Promise<{ ids: string[]; elapsedMs: number[] }> {
    const elapsedMs: number[] = []
    let ids: string[] = []
    for (let repeat = 0; repeat < repeats; repeat += 1) {
      const started = performance.now()
      const found = await standingFactCandidates(this.pool, { agentId: this.agentId, channelId: this.roomId,
        organizationId: this.organizationId, userId: this.askerId,
        scopes: { audienceIds: [this.roomId], audienceTypes: ['channel'] } as never })
      elapsedMs.push(performance.now() - started)
      ids = found.map(fact => this.byUuid.get(fact.id) ?? fact.id)
    }
    return { elapsedMs, ids }
  }

  async count(): Promise<number> {
    const result = await this.pool.query(
      'SELECT count(*)::int AS n FROM thoughts WHERE organization_id = $1::uuid AND deleted_at IS NULL',
      [this.organizationId])
    return (result.rows[0] as { n: number }).n
  }

  async search(query: BenchQuery, options: { nearest?: boolean } = {}): Promise<EngineResult> {
    const vector = Array.from(this.cache.get(this.cache.tagFor('thoughts', 'query'), query.text))
    const started = performance.now()
    const rows = await searchThoughtCandidatesInScopes({
      audienceIds: [this.roomId], audienceTypes: ['channel'], currentAudienceId: this.roomId,
      currentAudienceType: 'channel', limit: RECALL_SEARCHED, organizationId: this.organizationId, teamId: this.teamId,
      query: query.text, queryEmbedding: vector, runningAgentId: this.agentId,
    }, this.pool)
    const elapsedMs = performance.now() - started
    const ids = rows.map(row => row.id)
    const lexical = await this.pool.query(
      `SELECT id FROM thoughts WHERE id = ANY($1::uuid[]) AND numnode(websearch_to_tsquery('english', $2)) > 0
         AND search_vector @@ websearch_to_tsquery('english', $2)`, [ids, query.text])
    const matched = new Set((lexical.rows as Array<{ id: string }>).map(row => row.id))
    const nearest = options.nearest === false ? [] : await this.nearest(vector)
    return {
      queryId: query.id,
      ranked: ids.map(id => this.byUuid.get(id) ?? id),
      cosine: rows.map(row => typeof row.relevance_similarity === 'number' ? row.relevance_similarity
        : row.relevance_similarity == null ? null : Number(row.relevance_similarity)),
      lexical: ids.map(id => matched.has(id)),
      nearest, elapsedMs,
    }
  }

  private async nearest(vector: number[]): Promise<EngineResult['nearest']> {
    // The exact nearest neighbours, past any index, for measuring floors the search does not apply.
    const client = await this.pool.connect()
    try {
      await client.query('BEGIN')
      await client.query('SET LOCAL enable_indexscan = off')
      await client.query('SET LOCAL enable_bitmapscan = off')
      const found = await client.query(
        `SELECT id, 1 - (embedding <=> $1::vector) AS cosine FROM thoughts
         WHERE organization_id = $2::uuid AND deleted_at IS NULL AND embedding IS NOT NULL
         ORDER BY embedding <=> $1::vector LIMIT ${NEAREST_DEPTH}`, [vectorLiteral(vector), this.organizationId])
      await client.query('COMMIT')
      return (found.rows as Array<{ id: string; cosine: number }>)
        .map(row => ({ id: this.byUuid.get(row.id) ?? row.id, cosine: Number(row.cosine) }))
    } catch (error) {
      await client.query('ROLLBACK')
      throw error
    } finally {
      client.release()
    }
  }
}
