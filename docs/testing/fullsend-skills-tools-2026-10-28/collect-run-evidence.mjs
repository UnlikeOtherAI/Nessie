import { spawnSync } from 'node:child_process'

// Read-only production evidence for this evaluation's explicitly named agents.
// Output contains identities, schemas/skill receipts, timings and metering only.
const runId = process.argv[2]
if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(runId ?? '')) {
  throw new Error('Supply one evaluation root run UUID.')
}
// No temporary tables: all scope is expressed in a CTE for each bounded read.
const eligible = `eligible AS (
  SELECT r.id FROM runs r JOIN agents a ON a.id=r.agent_id
  WHERE r.id='${runId}'::uuid
    AND a.name LIKE 'SkillToolEval 2026-10-28%'
    AND a.team_id='d7d7a245-a47a-48d2-bd82-fd505faae303'::uuid
), selected AS (
  SELECT r.* FROM runs r WHERE EXISTS (SELECT 1 FROM eligible)
    AND (r.id='${runId}'::uuid OR r.delegation_root_run_id='${runId}'::uuid)
)`
const reads = `
BEGIN READ ONLY;
SET LOCAL statement_timeout = 5000;
WITH ${eligible}
SELECT jsonb_build_object('kind','run','run_id',r.id,'agent_id',r.agent_id,
  'status',r.status,'created_at',r.created_at,'started_at',r.started_at,
  'finished_at',r.finished_at,'context_window_tokens',r.model_context_window_tokens,
  'skill_policy_snapshot',r.skill_policy_snapshot,
  'outcome_provider',r.outcome_model_provider,'outcome_model',r.outcome_model,
  'local_model_digest',r.local_inference_model_digest)
FROM selected r ORDER BY r.created_at LIMIT 100;
WITH ${eligible}
SELECT jsonb_build_object('kind','inference','run_id',e.run_id,
  'invocation_id',e.inference_invocation_id,'provider',e.provider,'model',e.model,
  'billing_source',e.billing_source,'occurred_at',e.occurred_at,
  'input_tokens',e.input_tokens,'output_tokens',e.output_tokens,
  'cache_read_tokens',e.cache_read_tokens,'cache_write_tokens',e.cache_write_tokens,
  'provider_cost_amount',e.provider_cost_amount,'provider_cost_currency',e.provider_cost_currency,
  'estimated_cost_amount',e.estimated_cost_amount,'estimated_cost_currency',e.estimated_cost_currency,
  'task_worker',e.metadata->'taskWorker','utility_purpose',e.metadata->'utilityPurpose')
FROM token_ledger_events e JOIN selected r ON r.id=e.run_id
ORDER BY e.occurred_at,e.id LIMIT 500;
WITH ${eligible}
SELECT jsonb_build_object('kind','tool','run_id',t.run_id,'tool_call_id',t.id,
  'tool_name',t.tool_name,'success',t.success,'started_at',t.started_at,
  'duration_ms',t.duration_ms,
  'discovery_input',CASE WHEN t.tool_name IN ('skills_list','skill_read')
    THEN t.input_summary ELSE NULL END,
  'discovery_receipt',CASE
    WHEN t.tool_name IN ('tool_catalog','skills_list') THEN left(t.output_preview,8000)
    WHEN t.tool_name='skill_read' THEN split_part(t.output_preview,chr(10),1)
    ELSE NULL END)
FROM tool_calls t JOIN selected r ON r.id=t.run_id
ORDER BY t.started_at,t.id LIMIT 1000;
ROLLBACK;
`
const result = spawnSync('ssh', [
  '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=5', 'root@178.105.82.46',
  'docker exec -i nessie-postgres psql -X -q -v ON_ERROR_STOP=1 -U nessie -d nessie -At',
], { input: reads, encoding: 'utf8', timeout: 30_000, maxBuffer: 2_000_000 })
if (result.error) throw result.error
if (result.status !== 0) {
  process.stderr.write(result.stderr)
  process.exit(result.status ?? 1)
}
if (!result.stdout.trim()) throw new Error('Run is absent or outside this evaluation scope.')
process.stdout.write(result.stdout)
