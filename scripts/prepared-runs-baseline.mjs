#!/usr/bin/env node
// The "Measurable wins" of docs/plans/2026-09-29-prepared-runs, read from the
// rows that exist (docs/testing/prepared-runs.md holds the same SQL with what
// each number means). Run against any Nessie database:
//
//   node scripts/prepared-runs-baseline.mjs --database-url postgres://… [--since 2026-09-01] [--organization <uuid>]
//
// `DATABASE_URL` stands in for --database-url. Read-only; nothing is written.
import { createRequire } from 'node:module'

const { Client } = createRequire(new URL('../api/package.json', import.meta.url))('pg')

const args = process.argv.slice(2)
const flag = (name) => {
  const index = args.indexOf(name)
  return index >= 0 ? args[index + 1] : undefined
}
const databaseUrl = flag('--database-url') ?? process.env.DATABASE_URL
if (!databaseUrl) {
  console.error('prepared-runs-baseline: pass --database-url or set DATABASE_URL')
  process.exit(2)
}
const since = flag('--since') ?? new Date(Date.now() - 30 * 24 * 3_600_000).toISOString().slice(0, 10)
const organizationId = flag('--organization') ?? null

// One row per run: its first chat call, its lane, and the gap since the
// previous run on the same conversation key (thread, reply root, agent). The
// lane is read back from the pair's request-shape decision and the provider,
// because no ledger row records it.
const RUNS = `
WITH first_calls AS (
  SELECT DISTINCT ON (e.run_id)
    e.run_id, e.organization_id, e.provider, e.model, e.occurred_at,
    COALESCE(e.input_tokens, 0) AS input_tokens,
    COALESCE(e.cache_read_tokens, 0) AS cache_read_tokens,
    e.billing_source
  FROM token_ledger_events e
  WHERE e.run_id IS NOT NULL
    AND e.operation_type = 'chat'
    AND e.occurred_at >= $1::timestamptz
    AND ($2::uuid IS NULL OR e.organization_id = $2::uuid)
  ORDER BY e.run_id, e.occurred_at ASC
),
lanes AS (
  SELECT f.*,
    CASE
      WHEN m.request_shape = 'anthropic-messages' THEN 'anthropic-messages'
      WHEN f.provider = 'kimi' THEN 'kimi'
      WHEN f.billing_source = 'personal_subscription' THEN 'subscription:' || f.provider
      ELSE 'chat-completions'
    END AS lane
  FROM first_calls f
  LEFT JOIN inference_providers p
    ON p.organization_id = f.organization_id AND p.provider_key = f.provider
  LEFT JOIN inference_models m
    ON m.provider_id = p.id AND m.model = f.model
),
gaps AS (
  SELECT r.id AS run_id,
    r.created_at - LAG(r.finished_at) OVER (
      PARTITION BY r.thread_id, COALESCE(r.reply_root_message_id::text, 'none'), r.agent_id
      ORDER BY r.created_at
    ) AS gap
  FROM runs r
),
lanes_and_gaps AS (
  SELECT l.*, g.gap,
    CASE
      WHEN g.gap IS NULL THEN 'first run'
      WHEN g.gap < interval '5 minutes' THEN 'under 5 min'
      WHEN g.gap < interval '60 minutes' THEN '5–60 min'
      ELSE 'over 60 min'
    END AS gap_bucket
  FROM lanes l
  JOIN gaps g ON g.run_id = l.run_id
)
`

const QUERIES = [
  {
    title: 'Cache reads on follow-up runs — cache_read / (input + cache_read) on each run\'s first chat row, per lane and gap',
    sql: `${RUNS}
SELECT lane, gap_bucket, COUNT(*) AS runs,
  ROUND(AVG(cache_read_tokens::numeric / NULLIF(input_tokens + cache_read_tokens, 0)), 3) AS cache_share,
  ROUND(AVG(input_tokens + cache_read_tokens)) AS avg_prompt_tokens
FROM lanes_and_gaps
GROUP BY lane, gap_bucket ORDER BY lane, gap_bucket`,
  },
  {
    title: 'Input tokens per turn — input + cache_read on each run\'s first chat row, per lane',
    sql: `${RUNS}
SELECT lane, COUNT(*) AS runs,
  PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY input_tokens + cache_read_tokens) AS p50_prompt_tokens,
  PERCENTILE_CONT(0.9) WITHIN GROUP (ORDER BY input_tokens + cache_read_tokens) AS p90_prompt_tokens
FROM lanes_and_gaps
GROUP BY lane ORDER BY lane`,
  },
  {
    title: 'Model rounds per tool-using turn — tool_catalog calls per run that called any other tool',
    sql: `
SELECT PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY catalog_rounds) AS p50_catalog_rounds,
  ROUND(AVG(catalog_rounds), 2) AS avg_catalog_rounds, COUNT(*) AS tool_using_runs
FROM (
  SELECT c.run_id,
    COUNT(*) FILTER (WHERE c.tool_name = 'tool_catalog') AS catalog_rounds
  FROM tool_calls c
  JOIN agents a ON a.id = c.agent_id
  WHERE c.started_at >= $1::timestamptz
    AND ($2::uuid IS NULL OR a.organization_id = $2::uuid)
  GROUP BY c.run_id
  HAVING COUNT(*) FILTER (WHERE c.tool_name <> 'tool_catalog') > 0
) per_run`,
  },
  {
    title: 'Time to first useful tool call — first non-catalog tool call minus the run\'s start, in ms',
    sql: `
SELECT PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY first_useful_ms) AS p50_ms,
  PERCENTILE_CONT(0.9) WITHIN GROUP (ORDER BY first_useful_ms) AS p90_ms, COUNT(*) AS runs
FROM (
  SELECT r.id,
    EXTRACT(EPOCH FROM (MIN(c.started_at) - COALESCE(r.started_at, r.created_at))) * 1000 AS first_useful_ms
  FROM runs r
  JOIN agents a ON a.id = r.agent_id
  JOIN tool_calls c ON c.run_id = r.id AND c.tool_name <> 'tool_catalog'
  WHERE r.created_at >= $1::timestamptz
    AND ($2::uuid IS NULL OR a.organization_id = $2::uuid)
  GROUP BY r.id, r.started_at, r.created_at
) per_run`,
  },
  {
    title: 'Run timing — inference and tool counts per run (task_events run.timing)',
    sql: `
SELECT COUNT(*) AS runs,
  PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY (payload->>'inferenceCount')::numeric) AS p50_inference_count,
  PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY (payload->>'toolCount')::numeric) AS p50_tool_count,
  PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY (payload->>'inferenceMs')::numeric) AS p50_inference_ms
FROM task_events
WHERE event_type = 'run.timing' AND created_at >= $1::timestamptz AND ($2::uuid IS NULL OR TRUE)`,
  },
]

const client = new Client({ connectionString: databaseUrl })
await client.connect()
try {
  console.log(`prepared-runs baseline since ${since}${organizationId ? ` for organisation ${organizationId}` : ''}\n`)
  for (const query of QUERIES) {
    console.log(`## ${query.title}`)
    const { rows } = await client.query(query.sql, [since, organizationId])
    if (rows.length === 0) console.log('(no rows)')
    else console.table(rows)
    console.log()
  }
} finally {
  await client.end()
}
