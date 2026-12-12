-- Agent communication: efficiency side, measured on production before and after a release.
-- Read-only. Run it twice with the same window length, once before and once after:
--
--   psql "$DATABASE_URL" -v from=2026-11-01 -v to=2026-11-08 -f production-metrics.sql
--
-- No query selects message bodies, tool arguments or tool output: text columns are only
-- measured (length, pattern tests) or reduced to a structural label such as the catalogue action.
-- Steps are token_ledger_events rows with a run_id. A main step has no metadata.utilityPurpose;
-- a completion review has utilityPurpose = 'follow_up_review'; other utility calls are excluded.
-- Uncached input assumes input_tokens includes cache_read_tokens, as OpenAI-shaped providers report it.

BEGIN READ ONLY;
SET LOCAL statement_timeout = '120s';

-- (a) Uncached and cached input tokens by step kind. "Tool set changed" compares
--     metadata.providerWire.toolSchemaHash with the previous main step of the same run.
WITH steps AS (
  SELECT e.run_id, e.occurred_at, e.input_tokens, e.cache_read_tokens, e.output_tokens,
    e.metadata->>'utilityPurpose' AS purpose,
    e.metadata->'providerWire'->>'toolSchemaHash' AS tool_hash
  FROM token_ledger_events e
  WHERE e.run_id IS NOT NULL
    AND e.occurred_at >= :'from'::timestamptz AND e.occurred_at < :'to'::timestamptz
    AND (e.metadata->>'utilityPurpose' IS NULL OR e.metadata->>'utilityPurpose' = 'follow_up_review')
), ordered AS (
  SELECT s.*,
    row_number() OVER main_steps AS main_index,
    lag(s.tool_hash) OVER main_steps AS previous_hash
  FROM steps s
  WINDOW main_steps AS (PARTITION BY s.run_id, (s.purpose IS NULL) ORDER BY s.occurred_at)
)
SELECT
  CASE
    WHEN purpose = 'follow_up_review' THEN 'completion review'
    WHEN main_index = 1 THEN 'first step'
    WHEN tool_hash IS DISTINCT FROM previous_hash THEN 'step after tool set changed'
    ELSE 'step with same tool set'
  END AS step_kind,
  count(*) AS steps,
  sum(greatest(coalesce(input_tokens, 0) - coalesce(cache_read_tokens, 0), 0)) AS uncached_input_tokens,
  sum(coalesce(cache_read_tokens, 0)) AS cached_input_tokens,
  round(avg(greatest(coalesce(input_tokens, 0) - coalesce(cache_read_tokens, 0), 0))) AS avg_uncached_per_step,
  sum(coalesce(output_tokens, 0)) AS output_tokens
FROM ordered
GROUP BY 1
ORDER BY 1;

-- (b) Share of tool calls that are tool_catalog, by action, with failures, loads left out for the
--     room (schema_too_large; schema_budget before 8 Dec 2026) and loads that released operations.
--     The action is read from the stored input summary's "action" key and nothing else of it.
WITH calls AS (
  SELECT tc.tool_name, tc.success,
    substring(tc.input_summary FROM '"action":"([a-z_]+)"') AS action,
    position('"reason":"schema_budget"' IN coalesce(tc.output_preview, '')) > 0
      OR position('"reason":"schema_too_large"' IN coalesce(tc.output_preview, '')) > 0 AS schema_refused,
    position('"released":[' IN coalesce(tc.output_preview, '')) > 0 AS released
  FROM tool_calls tc
  WHERE tc.started_at >= :'from'::timestamptz AND tc.started_at < :'to'::timestamptz
)
SELECT
  coalesce(action, '(none)') AS catalog_action,
  count(*) AS calls,
  round(100.0 * count(*) / nullif((SELECT count(*) FROM calls), 0), 2) AS pct_of_all_tool_calls,
  count(*) FILTER (WHERE success IS FALSE) AS failed,
  count(*) FILTER (WHERE schema_refused) AS schema_refusals,
  count(*) FILTER (WHERE released AND action = 'load') AS loads_that_released
FROM calls
WHERE tool_name = 'tool_catalog'
GROUP BY 1
ORDER BY calls DESC;

-- (c) Distinct tool sets and main steps per run.
WITH per_run AS (
  SELECT e.run_id,
    count(*) AS main_steps,
    count(DISTINCT e.metadata->'providerWire'->>'toolSchemaHash') AS distinct_tool_sets,
    max((e.metadata->'providerWire'->>'toolCount')::int) AS max_tool_count
  FROM token_ledger_events e
  WHERE e.run_id IS NOT NULL AND e.metadata->>'utilityPurpose' IS NULL
    AND e.occurred_at >= :'from'::timestamptz AND e.occurred_at < :'to'::timestamptz
  GROUP BY e.run_id
)
SELECT
  count(*) AS runs,
  round(avg(main_steps), 2) AS avg_steps,
  percentile_cont(0.5) WITHIN GROUP (ORDER BY main_steps) AS median_steps,
  percentile_cont(0.9) WITHIN GROUP (ORDER BY main_steps) AS p90_steps,
  round(avg(distinct_tool_sets), 2) AS avg_distinct_tool_sets,
  percentile_cont(0.9) WITHIN GROUP (ORDER BY distinct_tool_sets) AS p90_distinct_tool_sets,
  round(avg(max_tool_count), 1) AS avg_max_tools_offered
FROM per_run;

-- (d) Completion reviews per run, and runs sent back at least once
--     (a main step recorded after a completion review in the same run).
WITH per_run AS (
  SELECT e.run_id,
    count(*) FILTER (WHERE e.metadata->>'utilityPurpose' = 'follow_up_review') AS reviews,
    min(e.occurred_at) FILTER (WHERE e.metadata->>'utilityPurpose' = 'follow_up_review') AS first_review_at,
    max(e.occurred_at) FILTER (WHERE e.metadata->>'utilityPurpose' IS NULL) AS last_main_at
  FROM token_ledger_events e
  WHERE e.run_id IS NOT NULL
    AND e.occurred_at >= :'from'::timestamptz AND e.occurred_at < :'to'::timestamptz
  GROUP BY e.run_id
)
SELECT
  count(*) AS runs,
  count(*) FILTER (WHERE reviews > 0) AS runs_reviewed,
  round(avg(reviews) FILTER (WHERE reviews > 0), 2) AS avg_reviews_per_reviewed_run,
  count(*) FILTER (WHERE first_review_at IS NOT NULL AND last_main_at > first_review_at) AS runs_sent_back,
  round(100.0 * count(*) FILTER (WHERE first_review_at IS NOT NULL AND last_main_at > first_review_at)
    / nullif(count(*) FILTER (WHERE reviews > 0), 0), 2) AS pct_reviewed_runs_sent_back
FROM per_run;

-- (e) Reply length by request length band, with counts of replies that leave bare identifiers
--     (UUIDs, or hex runs of 8+ mixing digits and a-f, outside Markdown link targets) or spell out
--     one of the run's own tool names. Bodies are measured here, never returned.
WITH replies AS (
  SELECT r.id AS run_id,
    length(req.content) AS request_chars,
    length(m.content) AS reply_chars,
    regexp_replace(m.content, '\]\([^)]*\)', ']', 'g') AS visible
  FROM runs r
  JOIN messages req ON req.id = r.trigger_message_id
  JOIN messages m ON m.metadata->>'postedByRunId' = r.id::text AND m.role = 'assistant'
  WHERE r.created_at >= :'from'::timestamptz AND r.created_at < :'to'::timestamptz
), flagged AS (
  SELECT rp.*,
    (rp.visible ~* '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
      OR rp.visible ~* '\m(?=[0-9a-f]*[0-9])(?=[0-9a-f]*[a-f])[0-9a-f]{8,}\M') AS has_bare_identifier,
    EXISTS (
      SELECT 1 FROM tool_calls tc
      WHERE tc.run_id = rp.run_id AND rp.visible ~ ('(^|[^A-Za-z0-9_])' || tc.tool_name || '($|[^A-Za-z0-9_])')
    ) AS has_operation_name
  FROM replies rp
)
SELECT
  CASE
    WHEN request_chars < 40 THEN '1: under 40'
    WHEN request_chars < 200 THEN '2: 40-199'
    WHEN request_chars < 1000 THEN '3: 200-999'
    ELSE '4: 1000+'
  END AS request_band,
  count(*) AS replies,
  percentile_cont(0.5) WITHIN GROUP (ORDER BY reply_chars) AS median_reply_chars,
  percentile_cont(0.9) WITHIN GROUP (ORDER BY reply_chars) AS p90_reply_chars,
  count(*) FILTER (WHERE has_bare_identifier) AS with_bare_identifiers,
  count(*) FILTER (WHERE has_operation_name) AS with_operation_names
FROM flagged
GROUP BY 1
ORDER BY 1;

ROLLBACK;
