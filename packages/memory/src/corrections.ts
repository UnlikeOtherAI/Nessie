import type { ThoughtAudienceType } from '@nessie/schemas'
import type { Pool } from 'pg'
import { computeFingerprint } from './fingerprint.js'
import { logRecalls, markRecallsInjected } from './recalls.js'
import { withTransaction } from './transaction.js'

type Queryable = Pick<Pool, 'query'>

export const DEFAULT_SESSION_CORRECTIONS_LIMIT = 5
export const DEFAULT_SESSION_CORRECTIONS_MAX_CHARS = 1_200

export type CorrectionStatus = 'active' | 'verified' | 'regressed' | 'retired'

export type CorrectionRecord = {
  checkedCount: number
  cleanStreak: number
  createdAt: string
  id: string
  importance: number
  lastNotes: string | null
  reason: string | null
  recurrenceCount: number
  rule: string
  scope: 'project' | 'organization'
  status: CorrectionStatus
}

export type RecordCorrectionInput = {
  actorId: string
  actorType: 'user' | 'agent' | 'service' | 'system'
  agentId?: string | null
  channelId?: string | null
  organizationId: string
  privateToAgentId?: string | null
  projectId?: string | null
  reason?: string
  rule: string
  scope?: 'project' | 'organization'
  threadId?: string | null
  userId?: string | null
}

export type ListActiveCorrectionsInput = {
  agentId?: string | null
  channelId?: string | null
  limit?: number
  logRecall?: {
    outputAudienceId: string
    outputAudienceType: ThoughtAudienceType
    requesterUserId?: string
    runId?: string | null
    sessionId?: string
  }
  organizationId: string
  projectId?: string | null
  query?: string
}

export type RecordCorrectionVerificationInput = {
  actorId: string
  actorType: 'user' | 'agent' | 'service' | 'system'
  notes?: string
  organizationId: string
  thoughtId: string
  verdict: 'kept' | 'recurred'
}

type CorrectionRow = {
  audience_type: string | null
  content: string
  created_at: Date | string
  id: string
  importance: number
  metadata: unknown
  reasoning: string | null
}

const asRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}

const readInt = (record: Record<string, unknown>, key: string): number => {
  const value = record[key]
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0
}

const readStatus = (record: Record<string, unknown>): CorrectionStatus => {
  const raw = record['status']
  if (raw === 'verified' || raw === 'regressed' || raw === 'retired') return raw
  return 'active'
}

const mapCorrectionRow = (row: CorrectionRow): CorrectionRecord => {
  const meta = asRecord(row.metadata)
  const reason = typeof meta['reason'] === 'string'
    ? meta['reason']
    : typeof row.reasoning === 'string' ? row.reasoning : null
  const lastNotes = typeof meta['lastNotes'] === 'string' ? meta['lastNotes'] : null
  return {
    checkedCount: readInt(meta, 'checkedCount'),
    cleanStreak: readInt(meta, 'cleanStreak'),
    createdAt: String(row.created_at),
    id: row.id,
    importance: row.importance,
    lastNotes,
    reason,
    recurrenceCount: readInt(meta, 'recurrenceCount'),
    rule: row.content,
    scope: row.audience_type === 'project' ? 'project' : 'organization',
    status: readStatus(meta),
  }
}

/**
 * Store a durable, disclosure-safe correction in Nessie's existing `thoughts`
 * and `thought_reasonings` tables so it survives across sessions and is
 * retrieved automatically when starting future coding or ticket runs.
 */
export const recordCorrection = async (
  input: RecordCorrectionInput,
  pool: Pool,
): Promise<{ correction: CorrectionRecord; isDuplicate: boolean }> => {
  const rule = input.rule.trim()
  if (!rule) throw new Error('Correction rule cannot be empty')
  const reason = input.reason?.trim() || 'Recorded from developer correction or retrospective.'
  const scope = input.scope ?? (input.projectId ? 'project' : 'organization')
  if (scope === 'project' && !input.projectId) {
    throw new Error('Project-scoped correction requires projectId')
  }
  const audienceType: ThoughtAudienceType = scope === 'project' ? 'project' : 'organization'
  const audienceId = scope === 'project' ? input.projectId! : input.organizationId
  const visibility = scope === 'project' ? 'project' : 'organization'
  const contentHash = computeFingerprint(rule)

  return withTransaction(pool, async (client) => {
    const existing = await client.query<CorrectionRow>(
      `SELECT t.id, t.content, t.importance, t.audience_type, t.metadata, t.created_at,
              (SELECT tr.reasoning FROM thought_reasonings tr
               WHERE tr.thought_id = t.id ORDER BY tr.created_at DESC LIMIT 1) AS reasoning
       FROM thoughts t
       WHERE t.organization_id = $1::uuid
         AND t.content_hash = $2
         AND t.audience_type = $3::"ThoughtAudienceType"
         AND t.audience_id = $4::uuid
         AND t.deleted_at IS NULL
       LIMIT 1`,
      [input.organizationId, contentHash, audienceType, audienceId],
    )
    if (existing.rows[0]) {
      return { correction: mapCorrectionRow(existing.rows[0]), isDuplicate: true }
    }

    const metadata = {
      checkedCount: 0,
      cleanStreak: 0,
      correction: true,
      lastNotes: null,
      reason,
      recurrenceCount: 0,
      status: 'active' as CorrectionStatus,
    }

    const inserted = await client.query<CorrectionRow>(
      `INSERT INTO thoughts (
         id, content, content_hash, owner_id, owner_type,
         audience_type, audience_id, private_to_agent_id,
         organization_id, project_id, channel_id, thread_id, user_id,
         visibility, sensitivity_tier, memory_type, memory_category,
         importance, metadata, created_at, updated_at
       )
       VALUES (
         gen_random_uuid(), $1, $2, $3, $4::"ThoughtOwnerType",
         $5::"ThoughtAudienceType", $6::uuid, $7::uuid,
         $8::uuid, $9::uuid, $10::uuid, $11::uuid, $12::uuid,
         $13::"ThoughtVisibility", 'normal'::"SensitivityTier",
         'procedural'::"ThoughtMemoryType", 'constraint'::"ThoughtMemoryCategory",
         0.9, $14::jsonb, now(), now()
       )
       RETURNING id, content, importance, audience_type, metadata, created_at, NULL::text AS reasoning`,
      [
        rule,
        contentHash,
        input.actorId,
        input.actorType === 'user' ? 'user' : input.actorType === 'agent' ? 'agent' : 'service',
        audienceType,
        audienceId,
        input.privateToAgentId ?? null,
        input.organizationId,
        input.projectId ?? null,
        input.channelId ?? null,
        input.threadId ?? null,
        input.userId ?? null,
        visibility,
        JSON.stringify(metadata),
      ],
    )
    const row = inserted.rows[0]!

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
      [row.id, input.actorType, input.actorId, JSON.stringify({ rule, scope })],
    )

    return {
      correction: mapCorrectionRow({ ...row, reasoning: reason }),
      isDuplicate: false,
    }
  })
}

const scoreQueryOverlap = (query: string, text: string): number => {
  const tokens = query
    .toLowerCase()
    .split(/[^a-z0-9\p{L}]+/u)
    .filter((token) => token.length >= 3)
  if (tokens.length === 0) return 0
  const haystack = text.toLowerCase()
  let hits = 0
  for (const token of new Set(tokens)) {
    if (haystack.includes(token)) hits += 1
  }
  return hits / Math.min(tokens.length, 8)
}

/**
 * Retrieve active, project/org disclosure-safe corrections for starting a run
 * or coding session. Never reads private-DM-tainted memories. Optionally logs
 * ThoughtRecall rows so session retrieval is auditable.
 */
export const listActiveCorrections = async (
  input: ListActiveCorrectionsInput,
  db: Queryable,
): Promise<CorrectionRecord[]> => {
  const limit = Math.max(1, Math.min(input.limit ?? DEFAULT_SESSION_CORRECTIONS_LIMIT, 20))
  const fetchLimit = Math.min(limit * 3, 40)

  const result = await db.query<CorrectionRow>(
    `SELECT t.id, t.content, t.importance, t.audience_type, t.metadata, t.created_at,
            (SELECT tr.reasoning FROM thought_reasonings tr
             WHERE tr.thought_id = t.id ORDER BY tr.created_at DESC LIMIT 1) AS reasoning
     FROM thoughts t
     WHERE t.organization_id = $1::uuid
       AND t.deleted_at IS NULL
       AND t.memory_type = 'procedural'::"ThoughtMemoryType"
       AND t.memory_category = 'constraint'::"ThoughtMemoryCategory"
       AND COALESCE(t.metadata->>'correction', 'false') = 'true'
       AND COALESCE(t.metadata->>'suppressed', 'false') <> 'true'
       AND COALESCE(t.metadata->>'status', 'active') <> 'retired'
       AND (t.private_to_agent_id IS NULL OR t.private_to_agent_id = $2::uuid)
       AND (
         (t.audience_type = 'organization'::"ThoughtAudienceType" AND t.audience_id = $1::uuid)
         OR ($3::uuid IS NOT NULL
             AND t.audience_type = 'project'::"ThoughtAudienceType"
             AND t.audience_id = $3::uuid)
       )
       AND NOT EXISTS (
         SELECT 1 FROM thought_disclosure_sources tds WHERE tds.thought_id = t.id
       )
     ORDER BY
       CASE WHEN COALESCE(t.metadata->>'status', 'active') = 'regressed' THEN 0 ELSE 1 END,
       t.importance DESC,
       t.updated_at DESC
     LIMIT $4`,
    [input.organizationId, input.agentId ?? null, input.projectId ?? null, fetchLimit],
  )

  const mapped = result.rows.map(mapCorrectionRow)
  const ranked = input.query && input.query.trim().length > 0
    ? [...mapped].sort((a, b) => {
        const regressedDelta = (b.status === 'regressed' ? 1 : 0) - (a.status === 'regressed' ? 1 : 0)
        if (regressedDelta !== 0) return regressedDelta
        const scoreA = a.importance + scoreQueryOverlap(input.query!, `${a.rule} ${a.reason ?? ''}`) * 0.5
        const scoreB = b.importance + scoreQueryOverlap(input.query!, `${b.rule} ${b.reason ?? ''}`) * 0.5
        return scoreB - scoreA
      })
    : mapped

  const selected = ranked.slice(0, limit)

  if (selected.length > 0 && input.logRecall) {
    const logged = await logRecalls(
      selected.map((item, idx) => ({
        channelId: input.channelId ?? undefined,
        outputAudienceId: input.logRecall!.outputAudienceId,
        outputAudienceType: input.logRecall!.outputAudienceType,
        queryEmbedding: null,
        queryText: input.query?.trim() || 'session-start-corrections',
        rankPosition: idx + 1,
        requesterUserId: input.logRecall!.requesterUserId ?? null,
        retrievalMode: 'lexical' as const,
        runId: input.logRecall!.runId ?? null,
        sessionId: input.logRecall!.sessionId,
        similarity: item.importance,
        thoughtId: item.id,
      })),
      db as Pool,
    )
    if (logged.length > 0) {
      await markRecallsInjected(
        logged.map((entry) => entry.id),
        input.logRecall.runId ?? null,
        db as Pool,
      )
    }
    await db.query(
      `UPDATE thoughts
       SET last_accessed_at = now(), access_count = access_count + 1, updated_at = now()
       WHERE id = ANY($1::uuid[])`,
      [selected.map((item) => item.id)],
    )
  }

  return selected
}

/**
 * Record whether a previously learned correction was kept or recurred in a
 * subsequent run/review. Keeps history auditable and raises priority on repeat.
 */
export const recordCorrectionVerification = async (
  input: RecordCorrectionVerificationInput,
  pool: Pool,
): Promise<CorrectionRecord> => {
  return withTransaction(pool, async (client) => {
    const found = await client.query<CorrectionRow>(
      `SELECT t.id, t.content, t.importance, t.audience_type, t.metadata, t.created_at,
              (SELECT tr.reasoning FROM thought_reasonings tr
               WHERE tr.thought_id = t.id ORDER BY tr.created_at DESC LIMIT 1) AS reasoning
       FROM thoughts t
       WHERE t.id = $1::uuid
         AND t.organization_id = $2::uuid
         AND t.deleted_at IS NULL
       FOR UPDATE`,
      [input.thoughtId, input.organizationId],
    )
    const row = found.rows[0]
    if (!row) throw new Error('Correction not found in this organisation')

    const meta = { ...asRecord(row.metadata) }
    const checkedCount = readInt(meta, 'checkedCount') + 1
    let cleanStreak = readInt(meta, 'cleanStreak')
    let recurrenceCount = readInt(meta, 'recurrenceCount')
    let status = readStatus(meta)
    let nextImportance = row.importance

    if (input.verdict === 'kept') {
      cleanStreak += 1
      if (cleanStreak >= 3 && status !== 'retired') status = 'verified'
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
       RETURNING id, content, importance, audience_type, metadata, created_at, NULL::text AS reasoning`,
      [JSON.stringify(nextMeta), nextImportance, row.id],
    )

    const nextOutcome = input.verdict === 'recurred'
      ? 'failed'
      : status === 'verified' ? 'successful' : null

    if (nextOutcome) {
      await client.query(
        `UPDATE thought_reasonings
         SET outcome = $1::"OutcomeStatus", outcome_notes = $2, outcome_at = now(), updated_at = now()
         WHERE thought_id = $3::uuid AND organization_id = $4::uuid`,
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
 * Format retrieved corrections into a compact, bounded prompt block so session
 * starts remember past mistakes without bloating context.
 */
export const formatCorrectionsBlock = (
  corrections: readonly CorrectionRecord[],
  maxChars = DEFAULT_SESSION_CORRECTIONS_MAX_CHARS,
): string | null => {
  if (corrections.length === 0) return null
  const header = 'Past corrections to remember (verified from team memory):'
  const lines: string[] = [header]
  let total = header.length

  for (const item of corrections) {
    const tag = item.status === 'regressed'
      ? `[RECURRED ${item.recurrenceCount}x] `
      : item.checkedCount > 0
        ? `[kept ${item.cleanStreak}/${item.checkedCount}] `
        : ''
    const line = `- ${tag}${item.rule.trim()}`
    if (total + line.length + 1 > maxChars) {
      if (lines.length === 1) {
        const room = Math.max(40, maxChars - total - 4)
        lines.push(`${line.slice(0, room)}...`)
      }
      break
    }
    lines.push(line)
    total += line.length + 1
  }

  return lines.join('\n')
}
