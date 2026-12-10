// Reads a question's run records from the baseline schema (api/prisma/schema.prisma at a8aa75e0ba).
// Read-only SQL through the checkout's own @prisma/client. Tables and columns, cited:
//
//   runs                  model Run, schema.prisma:5388-5631 (status :5440, started_at :5441, finished_at :5442,
//                         created_at :5443, decide_claimed_at :5448, decided_at :5449, trigger_message_id :5474,
//                         restart_of_run_id :5477, continuation_of_run_id :5481, delegation_root_run_id :5482);
//                         created by worker/src/run/orchestrate-dispatch.ts:165-182, finished by
//                         worker/src/run/execute/lifecycle.ts:227-229 and completion-commit.ts:55-62
//   tool_calls            model ToolCall, schema.prisma:8123-8152; one row per finished call, written by
//                         worker/src/run/execute/tool-events.ts:43-90; ordered by started_at ([run_id, started_at])
//   token_ledger_events   model TokenLedgerEvent, schema.prisma:9987-10062; one row per model invocation
//                         (inference_invocation_id unique), written by packages/runtime/src/ledger.ts:235-372
//                         with metadata.latencyMs (:354); flushed at the run's terminal points
//   task_events           model TaskEvent, schema.prisma:8110-8121; event_type 'run.timing' payload
//                         {runId, queueWaitMs, totalMs, inferenceMs, inferenceCount, toolMs, toolCount}
//                         (worker/src/run/execute/run-timing.ts:47-101)
//   messages              model Message, schema.prisma:4185-4259; the answer has client_message_id
//                         'run-reply:<runId>' (worker/src/run/execute/completion.ts:185,197)
//   queue_jobs            model QueueJob, schema.prisma:8156-8189; topics 'orchestrate.decide' (key
//                         'orchestrate:<messageId>', api/src/services/message-agent-wake.ts:21-31) and 'run.execute'
//                         (packages/db/src/queue.ts:176,219)
//
// Timestamps: Prisma writes `timestamp(3)` columns in UTC, so they are formatted with a literal Z;
// timestamptz columns are converted AT TIME ZONE 'UTC' first.
const iso = (column) => `to_char(${column}, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`
const isoTz = (column) => `to_char(${column} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`
const OPEN_JOB = `status IN ('pending', 'running')`
// `= ANY($1::uuid[])` with an empty list: pass one id that names no row instead.
const orNone = (ids) => (ids.length ? ids : ['00000000-0000-0000-0000-000000000000'])

const familyIds = async (prisma, messageId, threadId) => {
  const rows = await prisma.$queryRawUnsafe(`
    WITH RECURSIVE family AS (
      SELECT r.id FROM runs r WHERE r.trigger_message_id = $1::uuid OR r.thread_id = $2::uuid
      UNION
      SELECT c.id FROM runs c JOIN family f
        ON c.delegation_root_run_id = f.id OR c.continuation_of_run_id = f.id OR c.restart_of_run_id = f.id
    )
    SELECT id::text AS id FROM family`, messageId, threadId)
  return rows.map((row) => row.id)
}

export const runsForMessage = async (prisma, messageId, threadId) => {
  const ids = await familyIds(prisma, messageId, threadId)
  if (!ids.length) return []
  return prisma.$queryRawUnsafe(`
    SELECT r.id::text AS id, r.agent_id::text AS "agentId", r.thread_id::text AS "threadId", r.status::text AS status,
      r.trigger_message_id::text AS "triggerMessageId", r.continuation_of_run_id::text AS "continuationOfRunId",
      r.delegation_root_run_id::text AS "delegationRootRunId", r.restart_of_run_id::text AS "restartOfRunId",
      r.delegation_depth AS "delegationDepth", r.wait_kind AS "waitKind",
      ${iso('r.created_at')} AS "createdAt", ${iso('r.decide_claimed_at')} AS "decideClaimedAt",
      ${iso('r.decided_at')} AS "decidedAt", ${iso('r.started_at')} AS "startedAt", ${iso('r.finished_at')} AS "finishedAt",
      (EXTRACT(EPOCH FROM (r.finished_at - r.started_at)) * 1000)::int AS "runWallMs",
      (EXTRACT(EPOCH FROM (r.started_at - r.created_at)) * 1000)::int AS "queueWaitMs"
    FROM runs r WHERE r.id = ANY($1::uuid[]) ORDER BY r.created_at, r.id`, ids)
}

/** Anything that changes while a run is alive: statuses, tool rows, thinking chunks, stream events, the decide job. */
export const progressFingerprint = async (prisma, messageId, threadId, runs) => {
  const ids = runs.map((run) => run.id)
  const [row] = await prisma.$queryRawUnsafe(`
    SELECT
      (SELECT count(*)::int FROM tool_calls WHERE run_id = ANY($1::uuid[])) AS "toolCalls",
      (SELECT coalesce(max(id), 0)::text FROM run_thinking_chunks WHERE run_id = ANY($1::uuid[])) AS "thinking",
      (SELECT coalesce(max(id), 0)::text FROM thread_stream_events WHERE thread_id = $2::uuid) AS "stream",
      (SELECT status FROM queue_jobs WHERE idempotency_key = 'orchestrate:' || $3::text LIMIT 1) AS "decide"`,
  orNone(ids), threadId, messageId)
  return JSON.stringify({ ...row, runs: runs.map((run) => `${run.id}:${run.status}`) })
}

/** Open run work anywhere, and (with `since`) every job enqueued since then, by topic and status. */
export const openWork = async (prisma, since) => {
  const runs = await prisma.$queryRawUnsafe(
    `SELECT id::text AS id, status::text AS status FROM runs WHERE status IN ('pending', 'running')`)
  const jobs = await prisma.$queryRawUnsafe(`SELECT id::text AS id, topic, status FROM queue_jobs
    WHERE topic IN ('run.execute', 'orchestrate.decide') AND ${OPEN_JOB}`)
  if (!since) return { runs, jobs }
  const grouped = await prisma.$queryRawUnsafe(`SELECT topic, status, count(*)::int AS n FROM queue_jobs
    WHERE enqueued_at >= $1::timestamptz GROUP BY topic, status ORDER BY topic, status`, since.toISOString())
  const byTopic = {}
  for (const row of grouped) byTopic[row.topic] = { ...byTopic[row.topic], [row.status]: row.n }
  const open = grouped.filter((row) => ['pending', 'running'].includes(row.status)).reduce((sum, row) => sum + row.n, 0)
  return { runs, jobs, sinceSend: { open, byTopic } }
}

const sum = (rows, key) => rows.reduce((total, row) => total + (Number(row[key]) || 0), 0)

export const loadRunRecords = async (prisma, { messageId, threadId }) => {
  const runs = await runsForMessage(prisma, messageId, threadId)
  const ids = runs.map((run) => run.id)
  const [trigger] = await prisma.$queryRawUnsafe(`SELECT ${iso('created_at')} AS "createdAt" FROM messages
    WHERE id = $1::uuid`, messageId)
  const [decide] = await prisma.$queryRawUnsafe(`SELECT status, ${isoTz('enqueued_at')} AS "enqueuedAt",
      ${isoTz('started_at')} AS "startedAt", ${isoTz('completed_at')} AS "completedAt", error_message AS "errorMessage"
    FROM queue_jobs WHERE idempotency_key = 'orchestrate:' || $1::text LIMIT 1`, messageId)
  const toolCalls = await prisma.$queryRawUnsafe(`
    SELECT row_number() OVER (ORDER BY t.started_at, t.id)::int AS "order", t.run_id::text AS "runId",
      t.tool_name AS "toolName", t.input_summary AS "inputSummary", t.success,
      ${iso('t.started_at')} AS "startedAt", ${iso('t.ended_at')} AS "endedAt", t.duration_ms AS "durationMs",
      t.parent_tool_call_id::text AS "parentToolCallId", length(t.output_preview)::int AS "outputPreviewChars"
    FROM tool_calls t WHERE t.run_id = ANY($1::uuid[]) ORDER BY t.started_at, t.id`, orNone(ids))
  const modelRequests = await prisma.$queryRawUnsafe(`
    SELECT l.run_id::text AS "runId", l.provider, l.model, l.operation_type::text AS "operationType",
      l.input_tokens AS "inputTokens", l.output_tokens AS "outputTokens", l.cached_input_tokens AS "cachedInputTokens",
      l.cache_read_tokens AS "cacheReadTokens", l.cache_write_tokens AS "cacheWriteTokens", l.total_tokens AS "totalTokens",
      l.metadata->>'latencyMs' AS "latencyMs", l.metadata->>'systemComponent' AS "systemComponent",
      l.metadata->>'utilityPurpose' AS "utilityPurpose", l.metadata->>'toolCallId' AS "toolCallId",
      ${isoTz('l.occurred_at')} AS "occurredAt"
    FROM token_ledger_events l
    WHERE l.run_id = ANY($1::uuid[]) OR l.thread_id = $2::uuid
    ORDER BY l.occurred_at, l.id`, orNone(ids), threadId)
  const runTiming = await prisma.$queryRawUnsafe(`SELECT payload FROM task_events
    WHERE event_type = 'run.timing' AND payload->>'runId' = ANY($1::text[]) ORDER BY created_at`, orNone(ids))
  const replies = await prisma.$queryRawUnsafe(`
    SELECT m.id::text AS id, m.role::text AS role, m.agent_id::text AS "agentId", m.client_message_id AS "clientMessageId",
      m.metadata->>'postedByRunId' AS "postedByRunId", m.content, length(m.content)::int AS chars,
      ${iso('m.created_at')} AS "createdAt",
      (EXTRACT(EPOCH FROM (m.created_at - t.created_at)) * 1000)::int AS "msFromQuestion"
    FROM messages m JOIN messages t ON t.id = $2::uuid
    WHERE m.thread_id = $1::uuid AND m.id <> t.id AND m.created_at >= t.created_at
    ORDER BY m.created_at, m.id`, threadId, messageId)
  const answer = replies.find((reply) => ids.some((id) => reply.clientMessageId === `run-reply:${id}`))
    ?? [...replies].reverse().find((reply) => reply.role === 'assistant') ?? null
  const finished = runs.map((run) => run.finishedAt).filter(Boolean).sort()
  const lastFinish = finished.at(-1) ?? null
  const ms = (from, to) => (from && to ? Date.parse(to) - Date.parse(from) : null)
  return {
    trigger: { messageId, createdAt: trigger?.createdAt ?? null },
    decideJob: decide ?? null,
    runs,
    toolCalls,
    modelRequests: modelRequests.map((row) => ({ ...row, runBound: row.runId !== null,
      latencyMs: row.latencyMs === null ? null : Number(row.latencyMs) })),
    runTiming: runTiming.map((row) => row.payload),
    answer: answer && { ...answer, linkedBy: answer.clientMessageId?.startsWith('run-reply:') ? 'client_message_id'
      : 'latest assistant message' },
    threadMessagesAfterQuestion: replies.map(({ content, ...rest }) => rest),
    totals: {
      runs: runs.length,
      toolCalls: toolCalls.length,
      modelRequests: modelRequests.length,
      modelRequestsRunBound: modelRequests.filter((row) => row.runId !== null).length,
      // A cross-check when the ledger holds no row for a call: the worker's own count per run.
      inferenceCountFromRunTiming: runTiming.reduce((total, row) => total + (Number(row.payload?.inferenceCount) || 0), 0),
      requestsReportingTokens: modelRequests.filter((row) => row.inputTokens !== null).length,
      inputTokens: sum(modelRequests, 'inputTokens'),
      outputTokens: sum(modelRequests, 'outputTokens'),
      cachedInputTokens: sum(modelRequests, 'cachedInputTokens'),
      modelLatencyMs: sum(modelRequests, 'latencyMs'),
      toolMs: sum(toolCalls, 'durationMs'),
      wallMsToAnswer: answer?.msFromQuestion ?? null,
      wallMsToLastRunFinish: ms(trigger?.createdAt, lastFinish),
      models: [...new Set(modelRequests.map((row) => row.model))],
    },
  }
}
