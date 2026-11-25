-- Run against the isolated benchmark database. Extract no source bodies or tool arguments.
WITH usage AS (
  SELECT run_id, count(*) AS requests,
    count(*) FILTER (WHERE metadata ? 'promptTokensByAdapter') AS main_requests,
    sum(input_tokens) AS usage_input, sum(output_tokens) AS usage_output
  FROM token_ledger_events GROUP BY run_id
), calls AS (
  SELECT run_id, string_agg(tool_name, '|' ORDER BY started_at, id) AS tools,
    count(*) FILTER (WHERE NOT success) AS tool_failures
  FROM tool_calls GROUP BY run_id
)
SELECT r.id AS run_id, r.thread_id, r.trigger_message_id, r.created_at, r.status, u.requests, u.main_requests,
  u.usage_input, u.usage_output, coalesce(c.tools, '') AS tools, coalesce(c.tool_failures, 0) AS tool_failures
FROM runs r JOIN usage u ON u.run_id = r.id LEFT JOIN calls c ON c.run_id = r.id
ORDER BY r.created_at;
