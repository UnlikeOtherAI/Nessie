import type {
  ThoughtAudienceType,
  ThoughtRecallUserSignal,
  ThoughtSearchMode,
  AuthorizedActionContext,
} from '@nessie/schemas'
import {
  markRecallLedgerInjected,
  markRecallLedgerReferenced,
  THOUGHT_RECALL_LEDGER,
  writeRecallLedgerEntries,
  type RecallLedgerEntry,
} from '@nessie/retrieval'
import type { Pool } from 'pg'
import { applyLocalLearningEvent } from './learning-lifecycle.js'

type Queryable = Pick<Pool, 'query'>

export type RecallLogEntry = {
  thoughtId: string
  // Null for autonomous agent runs that have no requesting user.
  requesterUserId: string | null
  /** The run this recall was made for; absent outside a run (the API's own search). */
  runId?: string | null
  sessionId?: string
  channelId?: string
  // Null for multi-scope (per-agent) recalls, which span several audiences
  // rather than a single output audience.
  outputAudienceType: ThoughtAudienceType | null
  outputAudienceId: string | null
  queryText: string
  queryEmbedding: number[] | null
  similarity: number
  rankPosition: number
  retrievalMode: ThoughtSearchMode
  wasInjected?: boolean
  wasReferenced?: boolean
}

export type LoggedRecall = {
  id: string
  thoughtId: string
  rankPosition: number
  retrievalMode: ThoughtSearchMode
}

export type RecordRecallSignalInput = {
  recallId: string
  organizationId: string
  requesterUserId: string
  userSignal: ThoughtRecallUserSignal
}

export const logRecalls = async (
  entries: RecallLogEntry[],
  db: Queryable,
): Promise<LoggedRecall[]> => {
  const ledgerEntries: RecallLedgerEntry[] = entries.map((entry) => ({
    channelId: entry.channelId,
    contentId: entry.thoughtId,
    outputAudienceId: entry.outputAudienceId,
    outputAudienceType: entry.outputAudienceType,
    queryEmbedding: entry.queryEmbedding,
    queryText: entry.queryText,
    rankPosition: entry.rankPosition,
    requesterUserId: entry.requesterUserId,
    retrievalMode: entry.retrievalMode,
    runId: entry.runId ?? null,
    sessionId: entry.sessionId,
    similarity: entry.similarity,
    wasInjected: entry.wasInjected,
    wasReferenced: entry.wasReferenced,
  }))
  const logged = await writeRecallLedgerEntries(
    THOUGHT_RECALL_LEDGER,
    ledgerEntries,
    db,
  )

  return logged.map((recall) => ({
    id: recall.id,
    rankPosition: recall.rankPosition,
    retrievalMode: recall.retrievalMode as ThoughtSearchMode,
    thoughtId: recall.contentId,
  }))
}

export const recordRecallSignal = async (
  input: RecordRecallSignalInput,
  db: Queryable,
): Promise<boolean> => {
  const result = await db.query(
    `UPDATE thought_recalls AS tr
     SET user_signal = $1
     FROM thoughts AS t
     WHERE tr.id = $2
       AND tr.thought_id = t.id
       AND t.organization_id = $3
       AND (tr.requester_user_id IS NULL OR tr.requester_user_id = $4::uuid)
       AND thought_requester_has_access(
         $4::uuid,
         resolve_thought_audience_type(
           t.audience_type,
           t.visibility,
           t.owner_type,
           t.owner_id,
           t.user_id,
           t.organization_id,
           t.project_id,
           t.team_id,
           t.channel_id
         ),
         resolve_thought_audience_id(
           t.audience_id,
           resolve_thought_audience_type(
             t.audience_type,
             t.visibility,
             t.owner_type,
             t.owner_id,
             t.user_id,
             t.organization_id,
             t.project_id,
             t.team_id,
             t.channel_id
           ),
           t.organization_id,
           t.project_id,
           t.team_id,
           t.channel_id,
           t.user_id,
           t.owner_type,
           t.owner_id
         ),
         t.organization_id
       )
       AND (
         tr.output_audience_type IS NULL
         OR tr.output_audience_id IS NULL
         OR thought_audience_compatible_with_output(
           resolve_thought_audience_type(
             t.audience_type,
             t.visibility,
             t.owner_type,
             t.owner_id,
             t.user_id,
             t.organization_id,
             t.project_id,
             t.team_id,
             t.channel_id
           ),
           resolve_thought_audience_id(
             t.audience_id,
             resolve_thought_audience_type(
               t.audience_type,
               t.visibility,
               t.owner_type,
               t.owner_id,
               t.user_id,
               t.organization_id,
               t.project_id,
               t.team_id,
               t.channel_id
             ),
             t.organization_id,
             t.project_id,
             t.team_id,
             t.channel_id,
             t.user_id,
             t.owner_type,
             t.owner_id
           ),
           tr.output_audience_type,
           tr.output_audience_id,
           t.organization_id
         )
       )
       AND t.deleted_at IS NULL
     RETURNING tr.id`,
    [
      input.userSignal,
      input.recallId,
      input.organizationId,
      input.requesterUserId,
    ],
  )

  return result.rowCount !== null && result.rowCount > 0
}

/**
 * The memories a run was shown in its prompt. Only rows of that run are
 * marked (`runId`; null for recalls outside any run).
 */
export const markRecallsInjected = async (
  recallIds: string[],
  runId: string | null,
  db: Queryable,
): Promise<number> =>
  markRecallLedgerInjected(THOUGHT_RECALL_LEDGER, recallIds, runId, db)

/** The memories a run's own tool handed to the model, marked on that run's rows only. */
export const markRecallsReferenced = async (
  recallIds: string[],
  runId: string | null,
  db: Queryable,
): Promise<number> =>
  markRecallLedgerReferenced(THOUGHT_RECALL_LEDGER, recallIds, runId, db)

// --- Applied memories and their outcomes ---
// docs/standards/agent-memories.md → "Use". Every write below is one SQL
// statement, so the ledger row and the thought counter it justifies commit
// together on any replica, and a redelivered or concurrent write counts once.

/** What a recall-ledger write needs: a `pg` pool or client, or `recallLedgerDbOf(prisma)`. */
export type RecallLedgerDb = {
  query: (text: string, values?: unknown[]) => Promise<{ rows: unknown[] }>
  transaction?: <T>(run: (db: RecallLedgerDb) => Promise<T>) => Promise<T>
}

/** The ledger through Prisma, for a caller that holds no `pg` pool (the orchestrator, the API's reactions). */
export const recallLedgerDbOf = (
  prisma: { $queryRawUnsafe: <T = unknown>(query: string, ...values: unknown[]) => Promise<T>
    $transaction?: <T>(run: (tx: { $queryRawUnsafe: <R = unknown>(query: string, ...values: unknown[]) => Promise<R> })
      => Promise<T>) => Promise<T> },
): RecallLedgerDb => ({
  query: async (text, values = []) => ({ rows: await prisma.$queryRawUnsafe<unknown[]>(text, ...values) }),
  ...(prisma.$transaction ? { transaction: <T>(run: (db: RecallLedgerDb) => Promise<T>) =>
    prisma.$transaction!(tx => run(recallLedgerDbOf(tx))) } : {}),
})

export const RECALL_OUTCOMES = ['pass', 'fail', 'unknown'] as const
export type RecallOutcome = (typeof RECALL_OUTCOMES)[number]

/** Where an outcome came from: an executable check, the person's next turn, a thumb, a run that failed. */
export const RECALL_OUTCOME_SOURCES = ['verifier', 'next_turn', 'reaction', 'terminal'] as const
export type RecallOutcomeSource = (typeof RECALL_OUTCOME_SOURCES)[number]

export type MarkRecallAppliedInput = {
  organizationId: string
  runId: string
  thoughtId: string
  /** The memory-service revision the memory was read as, so its outcome can be reported there. */
  learned?: { bundleHash: string; revisionId: string } | null
  /** Recorded only when the run has no recall row for the thought yet (it was read without being recalled). */
  channelId?: string | null
  requesterUserId?: string | null
  sessionId?: string | null
}

const APPLIED_ONCE_INDEX = 'thought_recalls_run_applied_once_idx'
const APPLIED_ONCE_DETAIL = 'Key (run_id, thought_id)='

const isAppliedOnceConflict = (error: unknown): boolean => {
  if (!error || typeof error !== 'object') return false
  const pg = error as { code?: unknown; constraint?: unknown; meta?: { code?: unknown; message?: unknown } }
  if (pg.code === '23505' && pg.constraint === APPLIED_ONCE_INDEX) return true
  return pg.code === 'P2010' && pg.meta?.code === '23505' && typeof pg.meta.message === 'string'
    && (pg.meta.message.includes(APPLIED_ONCE_INDEX) || pg.meta.message.includes(APPLIED_ONCE_DETAIL))
}

const readAppliedRecall = async (
  input: Pick<MarkRecallAppliedInput, 'organizationId' | 'runId' | 'thoughtId'>,
  db: RecallLedgerDb,
): Promise<{ fresh: false; recallId: string } | null> => {
  const { rows } = await db.query(
    `SELECT tr.id::text AS id
     FROM thought_recalls tr
     JOIN thoughts t ON t.id = tr.thought_id
     WHERE tr.run_id = $1::uuid AND tr.thought_id = $2::uuid
       AND tr.applied_at IS NOT NULL
       AND t.organization_id = $3::uuid AND t.deleted_at IS NULL
     LIMIT 1`,
    [input.runId, input.thoughtId, input.organizationId],
  )
  const row = (rows as { id: string }[])[0]
  return row ? { fresh: false, recallId: row.id } : null
}

/**
 * Serialises concurrent apply writes for one `(organization, run, thought)`
 * inside an active transaction, preventing READ COMMITTED false misses and
 * unique-index collisions across parallel tool calls (`memory_search`,
 * `memory_read`, `recordKeptMemories`). Every caller that can overlap a
 * transactional apply must take this lock; multi-thought batches sort by
 * `thoughtId` first.
 */
export const lockRecallApply = async (
  input: Pick<MarkRecallAppliedInput, 'organizationId' | 'runId' | 'thoughtId'>,
  db: RecallLedgerDb,
): Promise<void> => {
  // Project `1` rather than selecting `pg_advisory_xact_lock` directly:
  // `pg_advisory_xact_lock` returns `void`, which Prisma `$queryRawUnsafe` cannot deserialise.
  await db.query(
    'SELECT 1 FROM pg_advisory_xact_lock(hashtextextended($1::text, 0))',
    [`thought-recall-apply:${input.organizationId}:${input.runId}:${input.thoughtId}`],
  )
}

/**
 * The run used this memory — read it whole (`memory_read`) or cited it — once
 * per (run, thought). Marks the run's newest recall row of it, or records one
 * when the run reached the memory without a recall, and bumps
 * `thoughts.applied_count` in the same statement. Returns the row's id, with
 * `fresh: false` when the run had already applied it (including concurrently);
 * null only when the thought is not the organisation's or is gone.
 */
export const markRecallApplied = async (
  input: MarkRecallAppliedInput,
  db: RecallLedgerDb,
): Promise<{ fresh: boolean; recallId: string } | null> => {
  try {
    const { rows } = await db.query(
      `WITH live AS (
         SELECT id FROM thoughts WHERE id = $2::uuid AND organization_id = $3::uuid AND deleted_at IS NULL
       ),
       existing AS (
         SELECT id FROM thought_recalls
         WHERE run_id = $1::uuid AND thought_id = $2::uuid AND applied_at IS NOT NULL
           AND EXISTS (SELECT 1 FROM live)
       ),
       target AS (
         SELECT tr.id FROM thought_recalls tr
         WHERE tr.run_id = $1::uuid AND tr.thought_id = $2::uuid
           AND EXISTS (SELECT 1 FROM live) AND NOT EXISTS (SELECT 1 FROM existing)
         ORDER BY tr.created_at DESC, tr.id DESC
         LIMIT 1
       ),
       marked AS (
         UPDATE thought_recalls tr
         SET applied_at = now(), remember_revision_id = $4, remember_bundle_hash = $5
         FROM target WHERE tr.id = target.id AND tr.applied_at IS NULL
         RETURNING tr.id
       ),
       inserted AS (
         INSERT INTO thought_recalls (
           id, thought_id, run_id, requester_user_id, session_id, channel_id,
           query_text, rank_position, retrieval_mode, applied_at, remember_revision_id, remember_bundle_hash
         )
         SELECT gen_random_uuid(), live.id, $1::uuid, $6::uuid, $7, $8::uuid, '', 0, 'read', now(), $4, $5
         FROM live
         WHERE NOT EXISTS (SELECT 1 FROM existing) AND NOT EXISTS (SELECT 1 FROM target)
         ON CONFLICT DO NOTHING
         RETURNING id
       ),
       fresh AS (SELECT id FROM marked UNION ALL SELECT id FROM inserted),
       bumped AS (
         UPDATE thoughts SET applied_count = applied_count + 1
         WHERE id = $2::uuid AND EXISTS (SELECT 1 FROM fresh)
         RETURNING id
       )
       SELECT id::text AS id, true AS fresh FROM fresh
       UNION ALL
       SELECT id::text AS id, false AS fresh FROM existing`,
      [
        input.runId, input.thoughtId, input.organizationId,
        input.learned?.revisionId ?? null, input.learned?.bundleHash ?? null,
        input.requesterUserId ?? null, input.sessionId ?? null, input.channelId ?? null,
      ],
    )
    const row = (rows as { fresh: boolean; id: string }[])[0]
    if (row) return { fresh: row.fresh, recallId: row.id }
  } catch (error) {
    if (!isAppliedOnceConflict(error)) throw error
    try {
      return await readAppliedRecall(input, db)
    } catch {
      // An unlocked caller racing a transactional apply can trigger 23505 inside
      // that transaction, aborting it (25P02); rethrow the original conflict.
      throw error
    }
  }
  return readAppliedRecall(input, db)
}

export type RecordRecallOutcomeInput = {
  /** The live evidence author's delegated context; queued atomically with the ledger change. */
  reportAs?: AuthorizedActionContext
  organizationId: string
  outcome: RecallOutcome
  source: RecallOutcomeSource
  /** One ledger row (the verifier names it), or every applied row of a run. */
  target: { recallId: string } | { runId: string }
}

/** An applied memory whose outcome this write decided. */
export type RecordedRecallOutcome = {
  recallId: string
  rememberBundleHash: string | null
  rememberRevisionId: string | null
  runId: string | null
  thoughtId: string
}

/**
 * The outcome of the memories a run applied, from evidence that is not the
 * agent's own claim. Only applied rows take one — a memory merely shown gets
 * none. A later failure replaces a pass; a failure is never erased by a later
 * pass. Counters move with the ledger in the same statement, subtracting a
 * superseded pass, so concurrent or repeated evidence counts once. Returns
 * the rows whose verdict changed.
 */
const recordOutcomeInTransaction = async (
  input: RecordRecallOutcomeInput,
  db: RecallLedgerDb,
): Promise<RecordedRecallOutcome[]> => {
  const recallId = 'recallId' in input.target ? input.target.recallId : null
  const runId = 'runId' in input.target ? input.target.runId : null
  const { rows } = await db.query(
    `WITH target AS (
       SELECT tr.id, tr.outcome AS previous_outcome FROM thought_recalls tr
       JOIN thoughts t ON t.id = tr.thought_id AND t.organization_id = $3::uuid
       WHERE (($1::uuid IS NOT NULL AND tr.id = $1::uuid) OR ($2::uuid IS NOT NULL AND tr.run_id = $2::uuid))
         AND tr.applied_at IS NOT NULL AND t.deleted_at IS NULL
         AND ($4::text <> 'pass' OR t.metadata->'learning' IS NULL OR EXISTS (
           SELECT 1 FROM tool_calls tc WHERE tc.run_id = tr.run_id AND tc.started_at >= tr.applied_at
             AND tc.success IS TRUE
             AND tc.tool_name IN (SELECT jsonb_array_elements_text(t.metadata->'learning'->'toolNames'))
         ))
         AND tr.outcome IS DISTINCT FROM $4::text
         AND (tr.outcome IS NULL OR tr.outcome = 'unknown' OR ($4::text = 'fail' AND tr.outcome = 'pass'))
       FOR UPDATE OF tr
     ),
     decided AS (
       UPDATE thought_recalls tr
       SET outcome = $4::text, outcome_source = $5::text, outcome_at = now()
       FROM target
       WHERE tr.id = target.id AND tr.outcome IS DISTINCT FROM $4::text
         AND (tr.outcome IS NULL OR tr.outcome = 'unknown' OR ($4::text = 'fail' AND tr.outcome = 'pass'))
       RETURNING tr.id, tr.thought_id, tr.run_id, tr.remember_revision_id, tr.remember_bundle_hash,
                 target.previous_outcome
     ),
     counted AS (
       SELECT thought_id, count(*)::int AS n,
              count(*) FILTER (WHERE previous_outcome = 'pass')::int AS previous_passes
       FROM decided GROUP BY thought_id
     ),
     bumped AS (
       UPDATE thoughts t
       SET passed_count = t.passed_count + CASE WHEN $4::text = 'pass' THEN counted.n ELSE 0 END
                          - counted.previous_passes,
           failed_count = t.failed_count + CASE WHEN $4::text = 'fail' THEN counted.n ELSE 0 END
       FROM counted
       WHERE t.id = counted.thought_id AND $4::text IN ('pass', 'fail')
       RETURNING t.id
     )
     SELECT id::text AS "recallId", thought_id::text AS "thoughtId", run_id::text AS "runId",
            remember_revision_id AS "rememberRevisionId", remember_bundle_hash AS "rememberBundleHash"
     FROM decided`,
    [recallId, runId, input.organizationId, input.outcome, input.source],
  )
  const decided = rows as RecordedRecallOutcome[]
  if (input.reportAs?.actionContext.uoaIdentity && input.outcome !== 'unknown') for (const row of decided) {
    if (!row.rememberRevisionId || !row.rememberBundleHash || !row.runId) continue
    const eventId = `memory-use:${row.recallId}:${input.outcome}`
    await db.query(`INSERT INTO queue_jobs (topic, payload, idempotency_key, max_attempts)
      VALUES ('memory.outcome.report', $1::jsonb, $2, 1000) ON CONFLICT (idempotency_key) DO NOTHING`,
    [JSON.stringify({ actorContext: input.reportAs, eventId, ...row,
      outcome: input.outcome, source: input.source }), eventId])
  }
  if (input.outcome === 'fail') for (const row of decided) {
    // Quarantine is a local recall veto, not a competing lifecycle authority.
    // It survives an unavailable service or a revoked reporter until a receipt settles it.
    if (row.rememberRevisionId) await db.query(`UPDATE thoughts SET metadata = metadata
      || jsonb_build_object('remember_pending_failure', $3::text), updated_at = now()
      WHERE id = $1::uuid AND metadata->>'remember_revision_id' = $2`,
    [row.thoughtId, row.rememberRevisionId, `memory-use:${row.recallId}:fail`])
    await applyLocalLearningEvent(db, { organizationId: input.organizationId, thoughtId: row.thoughtId,
      event: { type: 'outcome', outcome: 'fail', runId: row.runId ?? row.recallId, mode: 'production' } })
  }
  return decided
}

/** Ledger, counters and local negative lifecycle evidence settle together. */
export const recordRecallOutcome = async (
  input: RecordRecallOutcomeInput, db: RecallLedgerDb,
): Promise<RecordedRecallOutcome[]> => {
  if (db.transaction) return db.transaction(tx => recordOutcomeInTransaction(input, tx))
  const pool = db as RecallLedgerDb & Partial<Pick<Pool, 'connect'>>
  if (!pool.connect) return recordOutcomeInTransaction(input, db)
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const decided = await recordOutcomeInTransaction(input, client)
    await client.query('COMMIT')
    return decided
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined)
    throw error
  } finally { client.release() }
}
