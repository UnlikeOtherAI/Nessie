import { lockPracticeMemory, retireMemoryDerivations } from './forget-derivations.js'
import type { Pool } from 'pg'
import { thoughtOfRecord } from './remember/thought-record.js'
import { THOUGHT_TEAM_JOINS_SQL, thoughtInTeamSql } from './scopes.js'
import { withTransaction } from './transaction.js'

// --- Outcome Tracking ---

export type RecordOutcomeInput = {
  thoughtId: string
  organizationId: string
  outcome: 'successful' | 'partially' | 'failed' | 'superseded'
  outcomeNotes?: string
  actorType: string
  actorId: string
}

export const recordOutcome = async (
  input: RecordOutcomeInput,
  pool: Pool,
): Promise<void> => {
  await withTransaction(pool, async (client) => {
    const result = await client.query(
      `UPDATE thought_reasonings AS tr
       SET outcome = $1, outcome_notes = $2, outcome_at = now(), updated_at = now()
       FROM thoughts AS t
       WHERE tr.thought_id = $3
         AND tr.thought_id = t.id
         AND t.organization_id = $4::uuid
         AND tr.outcome = 'pending'
       RETURNING tr.id`,
      [
        input.outcome,
        input.outcomeNotes ?? null,
        input.thoughtId,
        input.organizationId,
      ],
    )

    await client.query(
      `INSERT INTO thought_audit_logs (id, thought_id, action, actor_type, actor_id, diff, created_at)
       VALUES (gen_random_uuid(), $1, 'outcome_recorded', $2, $3, $4, now())`,
      [
        input.thoughtId,
        input.actorType,
        input.actorId,
        JSON.stringify({
          outcome: input.outcome,
          outcomeNotes: input.outcomeNotes,
          reasoningsUpdated: result.rowCount,
        }),
      ],
    )
  })
}

// --- Thought Linking ---

export type LinkThoughtsInput = {
  sourceId: string
  targetId: string
  organizationId: string
  relation: 'supersedes' | 'derived_from' | 'contradicts' | 'supports' | 'relates_to'
  metadata?: Record<string, unknown>
  actorType: string
  actorId: string
}

export const linkThoughts = async (
  input: LinkThoughtsInput,
  pool: Pool,
): Promise<string> => {
  return withTransaction(pool, async (client) => {
    const result = await client.query(
      `INSERT INTO thought_links (id, source_id, target_id, relation, metadata, created_at)
       SELECT gen_random_uuid(), source.id, target.id, $3, $4, now()
       FROM thoughts AS source
       CROSS JOIN thoughts AS target
       WHERE source.id = $1
         AND target.id = $2
         AND source.organization_id = $5::uuid
         AND target.organization_id = $5::uuid
       ON CONFLICT (source_id, target_id, relation) DO NOTHING
       RETURNING id`,
      [
        input.sourceId,
        input.targetId,
        input.relation,
        input.metadata ? JSON.stringify(input.metadata) : null,
        input.organizationId,
      ],
    )

    const insertedRow = result.rows[0] as { id: string } | undefined
    if (!insertedRow) {
      return '' // Link already exists (ON CONFLICT DO NOTHING)
    }
    const linkId = insertedRow.id

    if (input.relation === 'supersedes') {
      await client.query(
        `UPDATE thought_reasonings
         SET outcome = 'superseded',
             outcome_notes = 'Superseded by thought ' || $1,
             outcome_at = now(),
             updated_at = now()
         WHERE thought_id = $2
           AND outcome = 'pending'
           AND EXISTS (
             SELECT 1
             FROM thoughts AS t
             WHERE t.id = $2
               AND t.organization_id = $3::uuid
           )`,
        [input.sourceId, input.targetId, input.organizationId],
      )
    }

    await client.query(
      `INSERT INTO thought_audit_logs (id, thought_id, action, actor_type, actor_id, diff, created_at)
       VALUES (gen_random_uuid(), $1, 'linked', $2, $3, $4, now())`,
      [
        input.sourceId,
        input.actorType,
        input.actorId,
        JSON.stringify({ relation: input.relation, targetId: input.targetId }),
      ],
    )

    return linkId
  })
}

// --- Experience Query ---

export type ExperienceStats = {
  totalDecisions: number
  successful: number
  failed: number
  pending: number
  successRate: number
}

export const getExperienceStats = async (
  organizationId: string,
  actorId: string | null,
  /** The selected team: only decisions recorded on its thoughts are counted. */
  teamId: string,
  pool: Pool,
  requesterUserId?: string,
): Promise<ExperienceStats> => {
  const params: unknown[] = [organizationId, teamId]
  const clauses: string[] = ['r.organization_id = $1', thoughtInTeamSql(2), 'th.deleted_at IS NULL']
  if (actorId) {
    params.push(actorId)
    clauses.push(`r.actor_id = $${params.length}`)
  }
  if (requesterUserId) {
    params.push(requesterUserId)
    const idx = params.length
    clauses.push(`thought_requester_has_access(
      $${idx}::uuid,
      resolve_thought_audience_type(
        th.audience_type, th.visibility, th.owner_type, th.owner_id, th.user_id,
        th.organization_id, th.project_id, th.team_id, th.channel_id
      ),
      resolve_thought_audience_id(
        th.audience_id,
        resolve_thought_audience_type(
          th.audience_type, th.visibility, th.owner_type, th.owner_id, th.user_id,
          th.organization_id, th.project_id, th.team_id, th.channel_id
        ),
        th.organization_id, th.project_id, th.team_id, th.channel_id,
        th.user_id, th.owner_type, th.owner_id
      ),
      th.organization_id
    )`)
  }
  const whereClause = `WHERE ${clauses.join(' AND ')}`

  const result = await pool.query(
    `SELECT
       count(*) FILTER (WHERE r.outcome != 'pending') AS total_decisions,
       count(*) FILTER (WHERE r.outcome = 'successful') AS successful,
       count(*) FILTER (WHERE r.outcome = 'failed') AS failed,
       count(*) FILTER (WHERE r.outcome = 'pending') AS pending
     FROM thought_reasonings r
     JOIN thoughts th ON th.id = r.thought_id
     ${THOUGHT_TEAM_JOINS_SQL}
     ${whereClause}`,
    params,
  )

  const row = result.rows[0] as {
    total_decisions: string
    successful: string
    failed: string
    pending: string
  } | undefined

  const total = Number(row?.total_decisions ?? 0)
  const successful = Number(row?.successful ?? 0)
  const failed = Number(row?.failed ?? 0)
  const pending = Number(row?.pending ?? 0)

  return {
    totalDecisions: total,
    successful,
    failed,
    pending,
    successRate: total > 0 ? successful / total : 0,
  }
}

// --- Redaction ---

/**
 * Forget everything recalled from one message.
 *
 * A person's message is copied into `thoughts` at send time, so rewriting
 * `messages.content` to strip a credential leaves that copy behind and recall
 * serves the secret straight back into a later context. Deletion rather than
 * rewriting is deliberate: the row also carries an embedding of the plaintext,
 * and there is no way to un-embed a value.
 *
 * `thought_reasonings` and `thought_links` cascade from `thoughts.id`.
 *
 * Returns how many thoughts were forgotten, so a caller can record that the
 * scrub actually reached memory.
 */
export const forgetMessageThoughts = async (
  input: { messageId: string; organizationId: string },
  pool: Pool,
): Promise<number> => {
  const result = await withTransaction(pool, async (client) =>
    client.query(
      `DELETE FROM thoughts
       WHERE organization_id = $1
         AND metadata->>'source_message_id' = $2`,
      [input.organizationId, input.messageId],
    ))
  return result.rowCount ?? 0
}

/**
 * Forget the thought a forgotten memory was admitted from
 * (docs/standards/agent-memories.md → "What a person can do").
 *
 * What an agent learns is a Nessie thought first and a memory-service record
 * named by it (`thoughtRecordId`) second. Forgetting the record alone left the
 * thought in recall, so the agent still knew what the person had just been
 * told was forgotten. The thought is retired the way a superseded one is
 * (`supersedeMemory`): `deleted_at` takes it out of recall, deduplication,
 * merging and admission, and `remember_admission: forgotten` says why. It is
 * one row whatever audience it was kept for, so retiring it reaches everyone.
 *
 * Only a thought of the person's organisation and selected team that was
 * handed to the memory service by this agent (shared) or learned for this
 * person (personal) is retired; whether they may forget the memory
 * at all is decided before this is called. A record that names no thought, or
 * whose thought is already forgotten, retires nothing. A superseded practice
 * is still an authorized lineage root after its publisher wins the lock.
 */
export const forgetThoughtOfRecord = async (
  input: {
    cohortAgentId: string | null; organizationId: string; recordId: string; teamId: string; userId: string | null
  },
  db: Pick<Pool, 'query'>,
): Promise<number> => {
  const thoughtId = thoughtOfRecord(input.recordId)
  if (!thoughtId) return 0
  const retire = async (connection: Pick<Pool, 'query'>) => {
    await lockPracticeMemory(connection, input.teamId)
    const result = await connection.query(
      `UPDATE thoughts
       SET deleted_at = COALESCE(deleted_at, now()),
           metadata = COALESCE(metadata, '{}'::jsonb) || '{"remember_admission":"forgotten"}'::jsonb,
           updated_at = now()
       WHERE id IN (
         SELECT th.id FROM thoughts th
         ${THOUGHT_TEAM_JOINS_SQL}
         WHERE th.id = $1::uuid AND th.organization_id = $2::uuid
           AND (th.deleted_at IS NULL OR (th.metadata->>'memory_origin' = 'team_practice'
             AND th.metadata ? 'superseded_by' AND th.metadata->>'remember_admission' <> 'forgotten'))
           AND th.metadata->>'remember_admission' IS NOT NULL
           AND (($5::text IS NULL AND th.audience_type <> 'user' AND th.metadata->>'remember_agent_id' = $4)
             OR (th.audience_type = 'user' AND th.audience_id::text = $5
               AND th.metadata->>'remember_asker_id' = $5
               AND ((jsonb_typeof(th.metadata->'card_slot') = 'string' AND $4::text IS NULL)
                 OR (COALESCE(jsonb_typeof(th.metadata->'card_slot'), 'null') <> 'string'
                   AND th.metadata->>'remember_agent_id' = $4))))
           AND ${thoughtInTeamSql(3)}
       )`,
      [thoughtId, input.organizationId, input.teamId, input.cohortAgentId, input.userId],
    )
    if (result.rowCount) await retireMemoryDerivations(connection, thoughtId, input)
    return result.rowCount ?? 0
  }
  return 'totalCount' in db ? withTransaction(db as Pool, retire) : retire(db)
}
