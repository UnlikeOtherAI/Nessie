import type { Pool, PoolClient } from 'pg'
import {
  ELIGIBLE_CORRECTION_PREDICATE_SQL, eligibleAudienceSql, privateAgentMatchSql,
} from './correction-eligibility.js'
import {
  asCorrectionRecord,
  mapCorrectionRow,
  readCorrectionInt,
  readCorrectionStatus,
  type CorrectionRecord,
  type CorrectionRow,
  type CorrectionStatus,
  type RecordCorrectionVerificationInput,
  type RetireCorrectionInput,
} from './correction-format.js'
import { THOUGHT_TEAM_JOINS_SQL } from './scopes.js'
import { withTransaction } from './transaction.js'

/**
 * Record whether a previously learned correction was kept or recurred in a
 * subsequent run/review. Enforces the same team/project eligibility contract
 * as retrieval before mutating status.
 */
export const recordCorrectionVerification = async (
  input: RecordCorrectionVerificationInput,
  pool: Pool | PoolClient,
): Promise<CorrectionRecord> => {
  if (!input.teamId) throw new Error('Verifying a correction requires a selected team')
  const includeTeamScope = input.includeTeamScope !== false
  return withTransaction(pool, async (client) => {
    const found = await client.query<CorrectionRow>(
      `SELECT th.id, th.content, th.importance, th.audience_type, th.metadata,
              th.created_at, th.access_count, th.team_id, th.project_id,
              (SELECT tr.reasoning FROM thought_reasonings tr
               WHERE tr.thought_id = th.id ORDER BY tr.created_at DESC LIMIT 1) AS reasoning
       FROM thoughts th
       ${THOUGHT_TEAM_JOINS_SQL}
       WHERE ${ELIGIBLE_CORRECTION_PREDICATE_SQL}
         AND th.id = $3::uuid
         AND ${privateAgentMatchSql(5)}
         AND ${eligibleAudienceSql(4, includeTeamScope)}
       FOR UPDATE OF th`,
      [input.organizationId, input.teamId, input.thoughtId, input.projectId ?? null, input.agentId ?? null],
    )
    const row = found.rows[0]
    if (!row) throw new Error('Active correction not found in this team/project scope')
    const currentStatus = readCorrectionStatus(asCorrectionRecord(row.metadata))
    if (input.requireRegressedStatus && currentStatus !== 'regressed') {
      throw new Error('Correction is no longer regressed.')
    }

    const meta = { ...asCorrectionRecord(row.metadata) }
    const checkedCount = readCorrectionInt(meta, 'checkedCount') + 1
    let cleanStreak = readCorrectionInt(meta, 'cleanStreak')
    let recurrenceCount = readCorrectionInt(meta, 'recurrenceCount')
    let status = readCorrectionStatus(meta)
    let nextImportance = row.importance

    if (input.verdict === 'kept') {
      cleanStreak += 1
      if (cleanStreak >= 3) status = 'verified'
      else if (status === 'regressed') status = 'active'
    } else {
      recurrenceCount += 1
      cleanStreak = 0
      status = 'regressed'
      nextImportance = Math.min(0.99, Number((row.importance + 0.05).toFixed(2)))
    }

    const nextMeta = {
      ...meta,
      checkedCount,
      cleanStreak,
      correction: true,
      lastCheckedAt: new Date().toISOString(),
      lastNotes: input.notes?.trim() || null,
      recurrenceCount,
      status,
    }

    const updated = await client.query<CorrectionRow>(
      `UPDATE thoughts
       SET metadata = $1::jsonb, importance = $2, updated_at = now()
       WHERE id = $3::uuid
       RETURNING id, content, importance, audience_type, metadata, created_at,
                 access_count, team_id, project_id, NULL::text AS reasoning`,
      [JSON.stringify(nextMeta), nextImportance, row.id],
    )

    const nextOutcome = input.verdict === 'recurred'
      ? 'failed'
      : status === 'verified' ? 'successful' : null

    if (nextOutcome) {
      await client.query(
        `UPDATE thought_reasonings
         SET outcome = $1::"OutcomeStatus", outcome_notes = $2, outcome_at = now(), updated_at = now()
         WHERE thought_id = $3::uuid
           AND organization_id = $4::uuid
           AND reasoning_type = 'correction'::"ReasoningType"`,
        [nextOutcome, input.notes?.trim() ?? null, row.id, input.organizationId],
      )
    }

    await client.query(
      `INSERT INTO thought_audit_logs (id, thought_id, action, actor_type, actor_id, diff, created_at)
       VALUES (gen_random_uuid(), $1::uuid, 'correction_verified', $2, $3, $4::jsonb, now())`,
      [
        row.id,
        input.actorType,
        input.actorId,
        JSON.stringify({
          checkedCount,
          cleanStreak,
          notes: input.notes?.trim() ?? null,
          recurrenceCount,
          status,
          verdict: input.verdict,
        }),
      ],
    )

    return mapCorrectionRow({ ...updated.rows[0]!, reasoning: row.reasoning })
  })
}

/**
 * Retire an obsolete or graduated correction so stale rules do not accumulate
 * in team/project memory.
 */
export const retireCorrection = async (
  input: RetireCorrectionInput,
  pool: Pool | PoolClient,
): Promise<CorrectionRecord> => {
  if (!input.teamId) throw new Error('Retiring a correction requires a selected team')
  const includeTeamScope = input.includeTeamScope !== false
  return withTransaction(pool, async (client) => {
    const found = await client.query<CorrectionRow>(
      `SELECT th.id, th.content, th.importance, th.audience_type, th.metadata,
              th.created_at, th.access_count, th.team_id, th.project_id,
              (SELECT tr.reasoning FROM thought_reasonings tr
               WHERE tr.thought_id = th.id ORDER BY tr.created_at DESC LIMIT 1) AS reasoning
       FROM thoughts th
       ${THOUGHT_TEAM_JOINS_SQL}
       WHERE ${ELIGIBLE_CORRECTION_PREDICATE_SQL}
         AND th.id = $3::uuid
         AND ${privateAgentMatchSql(5)}
         AND ${eligibleAudienceSql(4, includeTeamScope)}
       FOR UPDATE OF th`,
      [input.organizationId, input.teamId, input.thoughtId, input.projectId ?? null, input.agentId ?? null],
    )
    const row = found.rows[0]
    if (!row) throw new Error('Active correction not found in this team/project scope')
    const currentStatus = readCorrectionStatus(asCorrectionRecord(row.metadata))
    if (input.requireRegressedStatus && currentStatus !== 'regressed') {
      throw new Error('Correction is no longer regressed.')
    }

    const retiredAt = new Date().toISOString()
    const note = input.reason?.trim() || 'Retired during retrospective or review.'
    const nextMeta = {
      ...asCorrectionRecord(row.metadata),
      correction: true,
      lastNotes: note,
      retiredAt,
      status: 'retired' as CorrectionStatus,
    }

    const updated = await client.query<CorrectionRow>(
      `UPDATE thoughts
       SET metadata = $1::jsonb, deleted_at = now(), updated_at = now()
       WHERE id = $2::uuid
       RETURNING id, content, importance, audience_type, metadata, created_at,
                 access_count, team_id, project_id, NULL::text AS reasoning`,
      [JSON.stringify(nextMeta), row.id],
    )

    await client.query(
      `UPDATE thought_reasonings
       SET outcome = 'superseded'::"OutcomeStatus", outcome_notes = $1, outcome_at = now(), updated_at = now()
       WHERE thought_id = $2::uuid
         AND organization_id = $3::uuid
         AND reasoning_type = 'correction'::"ReasoningType"`,
      [note, row.id, input.organizationId],
    )

    await client.query(
      `INSERT INTO thought_audit_logs (id, thought_id, action, actor_type, actor_id, diff, created_at)
       VALUES (gen_random_uuid(), $1::uuid, 'correction_retired', $2, $3, $4::jsonb, now())`,
      [row.id, input.actorType, input.actorId, JSON.stringify({ reason: note, retiredAt })],
    )

    return mapCorrectionRow({ ...updated.rows[0]!, reasoning: row.reasoning })
  })
}
