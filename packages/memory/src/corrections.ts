import type { ThoughtAudienceType } from '@nessie/schemas'
import type { Pool } from 'pg'
import {
  asCorrectionRecord,
  CORRECTION_RULE_MAX_CHARS,
  CORRECTIONS_BLOCK_HEADER,
  DEFAULT_SESSION_CORRECTIONS_LIMIT,
  DEFAULT_SESSION_CORRECTIONS_MAX_CHARS,
  formatCorrectionMemoryBlockText,
  formatCorrectionsBlock,
  formatCorrectionsBlockWithDelivered,
  mapCorrectionRow,
  readCorrectionInt,
  readCorrectionStatus,
  type CorrectionRecord,
  type CorrectionRow,
  type CorrectionScope,
  type CorrectionStatus,
  type ListActiveCorrectionsInput,
  type LogCorrectionRecallsInput,
  type RecordCorrectionInput,
  type RecordCorrectionVerificationInput,
  type RetireCorrectionInput,
} from './correction-format.js'
import { insertThoughtDisclosureSources, uniquePrivateConversationSources } from './disclosure-sources.js'
import { computeFingerprint } from './fingerprint.js'
import { logRecalls, markRecallsInjected } from './recalls.js'
import { THOUGHT_TEAM_JOINS_SQL, thoughtInTeamSql } from './scopes.js'
import { withTransaction } from './transaction.js'

export {
  CORRECTION_RULE_MAX_CHARS, CORRECTIONS_BLOCK_HEADER,
  DEFAULT_SESSION_CORRECTIONS_LIMIT, DEFAULT_SESSION_CORRECTIONS_MAX_CHARS,
  formatCorrectionMemoryBlockText, formatCorrectionsBlock, formatCorrectionsBlockWithDelivered,
  type CorrectionRecord, type CorrectionScope, type CorrectionStatus, type ListActiveCorrectionsInput,
  type LogCorrectionRecallsInput, type RecordCorrectionInput, type RecordCorrectionVerificationInput,
  type RetireCorrectionInput,
}

type Queryable = Pick<Pool, 'query'>

const eligibleAudienceSql = (projectParamIndex: number, includeTeamScope: boolean): string =>
  includeTeamScope
    ? `((th.audience_type = 'team'::"ThoughtAudienceType" AND th.audience_id = $2::uuid) `
      + `OR ($${projectParamIndex}::uuid IS NOT NULL `
      + `AND th.audience_type = 'project'::"ThoughtAudienceType" AND th.audience_id = $${projectParamIndex}::uuid))`
    : `($${projectParamIndex}::uuid IS NOT NULL `
      + `AND th.audience_type = 'project'::"ThoughtAudienceType" AND th.audience_id = $${projectParamIndex}::uuid)`

const privateAgentMatchSql = (agentParamIndex: number): string =>
  `(th.private_to_agent_id IS NULL OR ($${agentParamIndex}::uuid IS NOT NULL `
  + `AND th.private_to_agent_id = $${agentParamIndex}::uuid))`

const ELIGIBLE_CORRECTION_PREDICATE_SQL = `
  th.organization_id = $1::uuid AND ${thoughtInTeamSql(2)} AND th.deleted_at IS NULL
  AND th.memory_type = 'procedural'::"ThoughtMemoryType"
  AND th.memory_category = 'constraint'::"ThoughtMemoryCategory"
  AND COALESCE(th.metadata->>'correction', 'false') = 'true'
  AND COALESCE(th.metadata->>'suppressed', 'false') <> 'true'
  AND COALESCE(th.metadata->>'status', 'active') <> 'retired'
  AND th.visibility <> 'private'::"ThoughtVisibility"
  AND NOT EXISTS (SELECT 1 FROM thought_disclosure_sources tds WHERE tds.thought_id = th.id)`

/**
 * Store a durable, team-scoped correction in Nessie's `thoughts` and
 * `thought_reasonings` tables. Never silently widens a project request to team
 * scope, and always carries private-conversation disclosure lineage when
 * present so private DMs cannot launder secrets into shared sessions.
 */
export const recordCorrection = async (
  input: RecordCorrectionInput,
  pool: Pool,
): Promise<{ correction: CorrectionRecord; isDuplicate: boolean }> => {
  const rule = input.rule.trim()
  if (!rule) throw new Error('Correction rule cannot be empty')
  if (!input.teamId) throw new Error('Correction requires a selected team')
  const reason = input.reason?.trim() || 'Recorded from developer correction or retrospective.'
  const scope: CorrectionScope = input.scope ?? (input.projectId ? 'project' : 'team')
  if (scope === 'project' && !input.projectId) {
    throw new Error('Project-scoped correction requires projectId')
  }

  const audienceType: ThoughtAudienceType = scope === 'project' ? 'project' : 'team'
  const audienceId = scope === 'project' ? input.projectId! : input.teamId
  const visibility = scope === 'project' ? 'project' : 'team'
  const contentHash = computeFingerprint(rule)
  const privateSources = uniquePrivateConversationSources(input.privateSources ?? [])

  return withTransaction(pool, async (client) => {
    if (privateSources.length === 0) {
      const existing = await client.query<CorrectionRow>(
        `SELECT th.id, th.content, th.importance, th.audience_type, th.metadata,
                th.created_at, th.access_count, th.team_id, th.project_id,
                (SELECT tr.reasoning FROM thought_reasonings tr
                 WHERE tr.thought_id = th.id ORDER BY tr.created_at DESC LIMIT 1) AS reasoning
         FROM thoughts th
         ${THOUGHT_TEAM_JOINS_SQL}
         WHERE ${ELIGIBLE_CORRECTION_PREDICATE_SQL}
           AND th.private_to_agent_id IS NOT DISTINCT FROM $6::uuid
           AND th.content_hash = $3
           AND th.audience_type = $4::"ThoughtAudienceType"
           AND th.audience_id = $5::uuid
         LIMIT 1`,
        [
          input.organizationId,
          input.teamId,
          contentHash,
          audienceType,
          audienceId,
          input.privateToAgentId ?? null,
        ],
      )
      if (existing.rows[0]) {
        return { correction: mapCorrectionRow(existing.rows[0]), isDuplicate: true }
      }
    }

    const metadata = {
      checkedCount: 0,
      cleanStreak: 0,
      correction: true,
      lastCheckedAt: null,
      lastNotes: null,
      reason,
      recurrenceCount: 0,
      retiredAt: null,
      status: 'active' as CorrectionStatus,
    }

    const inserted = await client.query<CorrectionRow>(
      `INSERT INTO thoughts (
         id, content, content_hash, owner_id, owner_type,
         audience_type, audience_id, private_to_agent_id,
         organization_id, team_id, project_id, channel_id, thread_id, user_id,
         visibility, sensitivity_tier, memory_type, memory_category,
         importance, metadata, created_at, updated_at
       )
       VALUES (
         gen_random_uuid(), $1, $2, $3, $4::"ThoughtOwnerType",
         $5::"ThoughtAudienceType", $6::uuid, $7::uuid,
         $8::uuid, $9::uuid, $10::uuid, $11::uuid, $12::uuid, $13::uuid,
         $14::"ThoughtVisibility", 'normal'::"SensitivityTier",
         'procedural'::"ThoughtMemoryType", 'constraint'::"ThoughtMemoryCategory",
         0.9, $15::jsonb, now(), now()
       )
       RETURNING id, content, importance, audience_type, metadata, created_at,
                 access_count, team_id, project_id, NULL::text AS reasoning`,
      [
        rule,
        contentHash,
        input.actorId,
        input.actorType === 'user' ? 'user' : input.actorType === 'agent' ? 'agent' : 'service',
        audienceType,
        audienceId,
        input.privateToAgentId ?? null,
        input.organizationId,
        input.teamId,
        scope === 'project' ? input.projectId! : null,
        input.channelId ?? null,
        input.threadId ?? null,
        input.userId ?? null,
        visibility,
        JSON.stringify(metadata),
      ],
    )
    const row = inserted.rows[0]!

    if (privateSources.length > 0) {
      await insertThoughtDisclosureSources(client, {
        organizationId: input.organizationId,
        sources: privateSources,
        thoughtId: row.id,
      })
    }

    await client.query(
      `INSERT INTO thought_reasonings (
         id, thought_id, reasoning_type, confidence, reasoning,
         actor_type, actor_id, outcome, organization_id, created_at, updated_at
       )
       VALUES (
         gen_random_uuid(), $1::uuid, 'correction'::"ReasoningType", 0.9, $2,
         $3, $4, 'pending'::"OutcomeStatus", $5::uuid, now(), now()
       )`,
      [row.id, reason, input.actorType, input.actorId, input.organizationId],
    )

    await client.query(
      `INSERT INTO thought_audit_logs (id, thought_id, action, actor_type, actor_id, diff, created_at)
       VALUES (gen_random_uuid(), $1::uuid, 'correction_recorded', $2, $3, $4::jsonb, now())`,
      [
        row.id,
        input.actorType,
        input.actorId,
        JSON.stringify({
          privateLineageAttached: privateSources.length > 0,
          projectId: scope === 'project' ? input.projectId : null,
          rule,
          scope,
          teamId: input.teamId,
        }),
      ],
    )

    return {
      correction: mapCorrectionRow({
        ...row,
        has_private_sources: privateSources.length > 0,
        reasoning: reason,
      }),
      isDuplicate: false,
    }
  })
}

/**
 * Retrieve active, disclosure-safe project and team corrections inside the
 * selected team. Ordering is purely structural (regressed first, then project
 * over team, then importance and recency) — never substring-matched.
 */
export const listActiveCorrections = async (
  input: ListActiveCorrectionsInput,
  db: Queryable,
): Promise<CorrectionRecord[]> => {
  if (!input.teamId) return []
  const includeTeamScope = input.includeTeamScope !== false
  if (!includeTeamScope && !input.projectId) return []
  const limit = Math.max(1, Math.min(input.limit ?? DEFAULT_SESSION_CORRECTIONS_LIMIT, 20))

  const result = await db.query<CorrectionRow>(
    `SELECT th.id, th.content, th.importance, th.audience_type, th.metadata,
            th.created_at, th.access_count, th.team_id, th.project_id,
            (SELECT tr.reasoning FROM thought_reasonings tr
             WHERE tr.thought_id = th.id ORDER BY tr.created_at DESC LIMIT 1) AS reasoning
     FROM thoughts th
     ${THOUGHT_TEAM_JOINS_SQL}
     WHERE ${ELIGIBLE_CORRECTION_PREDICATE_SQL}
       AND ${privateAgentMatchSql(3)}
       AND ${eligibleAudienceSql(4, includeTeamScope)}
     ORDER BY
       CASE WHEN COALESCE(th.metadata->>'status', 'active') = 'regressed' THEN 0 ELSE 1 END,
       CASE WHEN th.audience_type = 'project'::"ThoughtAudienceType" THEN 0 ELSE 1 END,
       th.importance DESC,
       th.updated_at DESC
     LIMIT $5`,
    [input.organizationId, input.teamId, input.agentId ?? null, input.projectId ?? null, limit],
  )

  return result.rows.map(mapCorrectionRow)
}

/**
 * Return the true latest `created_at` timestamp among eligible active
 * corrections in scope (independent of retrieval priority ranking).
 */
export const latestEligibleCorrectionCreatedAt = async (
  input: Omit<ListActiveCorrectionsInput, 'limit'>,
  db: Queryable,
): Promise<string | null> => {
  if (!input.teamId) return null
  const includeTeamScope = input.includeTeamScope !== false
  if (!includeTeamScope && !input.projectId) return null
  const result = await db.query<{ latest_created_at: Date | string | null }>(
    `SELECT MAX(th.created_at) AS latest_created_at
     FROM thoughts th
     ${THOUGHT_TEAM_JOINS_SQL}
     WHERE ${ELIGIBLE_CORRECTION_PREDICATE_SQL}
       AND ${privateAgentMatchSql(3)}
       AND ${eligibleAudienceSql(4, includeTeamScope)}`,
    [input.organizationId, input.teamId, input.agentId ?? null, input.projectId ?? null],
  )
  const raw = result.rows[0]?.latest_created_at
  return raw ? new Date(raw).toISOString() : null
}

/**
 * Record recall & injection marks only after prompt assembly actually includes
 * these corrections in the model input.
 */
export const logCorrectionRecallsInjected = async (
  input: LogCorrectionRecallsInput,
  pool: Pool,
): Promise<void> => {
  if (input.corrections.length === 0) return
  const logged = await logRecalls(
    input.corrections.map((item, idx) => ({
      channelId: input.channelId ?? undefined,
      outputAudienceId: input.outputAudienceId,
      outputAudienceType: input.outputAudienceType,
      queryEmbedding: null,
      queryText: 'session-start-corrections',
      rankPosition: idx + 1,
      requesterUserId: input.requesterUserId ?? null,
      retrievalMode: 'lexical' as const,
      runId: input.runId ?? null,
      sessionId: input.sessionId,
      similarity: item.importance,
      thoughtId: item.id,
    })),
    pool,
  )
  if (logged.length > 0) {
    await markRecallsInjected(
      logged.map((entry) => entry.id),
      input.runId ?? null,
      pool,
    )
  }
  await pool.query(
    `UPDATE thoughts
     SET last_accessed_at = now(), access_count = access_count + 1, updated_at = now()
     WHERE id = ANY($1::uuid[])`,
    [input.corrections.map((item) => item.id)],
  )
}

/**
 * Record whether a previously learned correction was kept or recurred in a
 * subsequent run/review. Enforces the same team/project eligibility contract
 * as retrieval before mutating status.
 */
export const recordCorrectionVerification = async (
  input: RecordCorrectionVerificationInput,
  pool: Pool,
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
  pool: Pool,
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
