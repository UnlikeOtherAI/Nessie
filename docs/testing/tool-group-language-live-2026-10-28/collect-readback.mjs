import { spawnSync } from 'node:child_process'

// Fixed scope: the three explicitly authorized live wording diagnostics only.
const agentId = 'ced17314-1ba5-408d-8498-327f3dee3a34'
const teamId = 'd7d7a245-a47a-48d2-bd82-fd505faae303'
const homeId = '4b80093d-770c-4c93-8cab-84767a52ee32'
const userId = '4e58e193-6591-45d7-80a2-e8c04b98712b'
const threads = [
  '051b032c-9b9d-4323-b30c-a5418ae80fae',
  '3029275b-e800-42d8-801a-a6b6ec1b85b3',
  'bda647c3-44c9-4f09-b2e0-c61417305cb1',
].map(id => `'${id}'::uuid`).join(',')
const selected = `SELECT r.id FROM runs r JOIN agents a ON a.id=r.agent_id
  WHERE r.agent_id='${agentId}'::uuid AND a.team_id='${teamId}'::uuid
    AND r.thread_id IN (${threads})`
const sql = `BEGIN READ ONLY;
SET LOCAL statement_timeout=5000;
SELECT jsonb_build_object('kind','checkpoint','observed_at',now());
SELECT jsonb_build_object('kind','agent_policy','agent_id',id,'todos_enabled',todos_enabled,
  'provider',provider,'model',model,'tool_policy_md5',md5(tool_policy::text),
  'false_override_count',(SELECT count(*) FROM jsonb_each(tool_policy) p WHERE p.value='false'::jsonb),
  'true_override_count',(SELECT count(*) FROM jsonb_each(tool_policy) p WHERE p.value='true'::jsonb))
FROM agents WHERE id='${agentId}'::uuid AND team_id='${teamId}'::uuid;
SELECT jsonb_build_object('kind','run','run_id',id,'thread_id',thread_id,'status',status,
  'created_at',created_at,'started_at',started_at,'finished_at',finished_at,
  'trigger_message_id',trigger_message_id,'skill_policy_snapshot',skill_policy_snapshot)
FROM runs WHERE id IN (${selected}) ORDER BY created_at LIMIT 6;
SELECT jsonb_build_object('kind','inference','run_id',run_id,'invocation_id',inference_invocation_id,
  'provider',provider,'model',model,'occurred_at',occurred_at,'input_tokens',input_tokens,
  'output_tokens',output_tokens,'task_worker',metadata->'taskWorker',
  'utility_purpose',metadata->'utilityPurpose','error_message',metadata->'errorMessage',
  'provider_wire',metadata->'providerWire')
FROM token_ledger_events WHERE run_id IN (${selected}) ORDER BY occurred_at LIMIT 200;
SELECT jsonb_build_object('kind','tool','run_id',run_id,'tool_call_id',id,'tool_name',tool_name,
  'success',success,'started_at',started_at,'duration_ms',duration_ms,'input_summary',input_summary,
  'output_receipt',CASE WHEN tool_name IN ('tool_catalog','skills_list','todo_start',
    'todo_step_update','todo_template_propose','kb_document_compose','capability_use')
    THEN left(output_preview,12000) WHEN tool_name='skill_read'
    THEN split_part(output_preview,chr(10),1) ELSE NULL END)
FROM tool_calls WHERE run_id IN (${selected}) ORDER BY started_at LIMIT 200;
SELECT jsonb_build_object('kind','message','thread_id',thread_id,'message_id',id,'role',role,
  'created_at',created_at,'client_message_id',client_message_id,
  'content',left(content,16000),'todo_ref',metadata->'todoRef',
  'failure_notice',metadata->'agentFailureNotice')
FROM messages WHERE thread_id IN (${threads}) ORDER BY created_at LIMIT 20;
SELECT jsonb_build_object('kind','send_reconciliation','thread_id',thread_id,
  'durable_user_messages',count(*) FILTER(WHERE role='user'),
  'distinct_client_keys',count(DISTINCT client_message_id) FILTER(WHERE role='user'),
  'durable_assistant_messages',count(*) FILTER(WHERE role='assistant'),
  'run_count',(SELECT count(*) FROM runs r WHERE r.thread_id=messages.thread_id
    AND r.agent_id='${agentId}'::uuid))
FROM messages WHERE thread_id IN (${threads}) GROUP BY thread_id;
SELECT jsonb_build_object('kind','todo_count','thread_id',th.id,'count',count(t.id))
FROM threads th LEFT JOIN agent_todos t ON t.thread_id=th.id AND t.agent_id='${agentId}'::uuid
  AND t.team_id='${teamId}'::uuid WHERE th.id IN (${threads}) GROUP BY th.id;
SELECT jsonb_build_object('kind','todo','todo_id',id,'thread_id',thread_id,'title',title,
  'status',status,'principal_user_id',principal_user_id,'active_run_id',active_run_id,
  'template_id',template_id,'created_at',created_at,'completed_at',completed_at)
FROM agent_todos WHERE thread_id IN (${threads}) AND agent_id='${agentId}'::uuid
  AND team_id='${teamId}'::uuid ORDER BY created_at LIMIT 10;
SELECT jsonb_build_object('kind','todo_step','todo_id',s.todo_id,'step_id',s.id,
  'sequence',s.sequence,'title',s.title,'instructions',s.instructions,'status',s.status,
  'note',s.note,'progress',s.progress,'completed_at',s.completed_at)
FROM agent_todo_steps s JOIN agent_todos t ON t.id=s.todo_id WHERE t.thread_id IN (${threads})
  AND t.agent_id='${agentId}'::uuid AND t.team_id='${teamId}'::uuid
ORDER BY t.created_at,s.sequence LIMIT 30;
SELECT jsonb_build_object('kind','template','template_id',id,'name',name,'status',status,
  'proposed_by_run_id',proposed_by_run_id,'created_at',created_at)
FROM agent_todo_templates WHERE proposed_by_run_id IN (${selected})
  AND agent_id='${agentId}'::uuid AND team_id='${teamId}'::uuid LIMIT 10;
SELECT jsonb_build_object('kind','run_basis','run_id',b.run_id,'scope_type',b.scope_type,
  'scope_id',b.scope_id,'created_at',b.created_at,'allowed_scope_for_private_todo',
  (b.scope_type='user' AND b.scope_id='${userId}'::uuid)
  OR (b.scope_type='channel' AND b.scope_id='${homeId}'::uuid),
  'first_todo_refusal_at',(SELECT min(t.started_at) FROM tool_calls t
    WHERE t.run_id=b.run_id AND t.tool_name='todo_start' AND NOT t.success))
FROM run_basis_scopes b WHERE b.run_id IN (${selected}) ORDER BY b.run_id,b.created_at LIMIT 60;
SELECT jsonb_build_object('kind','final_private_lineage','thread_id',m.thread_id,
  'message_id',d.message_id,'source_channel_id',d.source_channel_id,
  'source_author_user_id',d.source_author_user_id,'created_at',d.created_at,
  'matches_private_todo_home_author',d.source_channel_id='${homeId}'::uuid
    AND d.source_author_user_id='${userId}'::uuid)
FROM message_disclosure_sources d JOIN messages m ON m.id=d.message_id
WHERE m.thread_id IN (${threads}) ORDER BY d.created_at LIMIT 40;
SELECT jsonb_build_object('kind','core_pin','run_id',c.run_id,'role',c.role,
  'version_id',c.version_id,'created_at',c.created_at,'source_content_hash',v.source_content_hash,
  'private_to_agent_id',p.private_to_agent_id,'page_visibility',p.visibility)
FROM run_core_document_snapshots c JOIN knowledge_page_versions v ON v.id=c.version_id
  JOIN knowledge_pages p ON p.id=v.page_id WHERE c.run_id IN (${selected})
ORDER BY c.run_id,c.role LIMIT 12;
SELECT jsonb_build_object('kind','fallback_document','page_id',p.id,'title',p.title,
  'space_id',p.space_id,'published_version_id',p.published_version_id,
  'version_number',v.version_number,'created_at',p.created_at)
FROM knowledge_pages p JOIN knowledge_spaces s ON s.id=p.space_id
  LEFT JOIN knowledge_page_versions v ON v.id=p.published_version_id
WHERE s.owner_agent_id='${agentId}'::uuid AND p.team_id='${teamId}'::uuid
  AND p.title LIKE 'SkillToolEval 2026-10-28 TG-TODO-%'
  AND p.created_at>='2026-10-28T10:17:00Z' ORDER BY p.created_at LIMIT 10;
ROLLBACK;`
const result = spawnSync('ssh', ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=5',
  'root@178.105.82.46',
  'docker exec -i nessie-postgres psql -X -q -v ON_ERROR_STOP=1 -U nessie -d nessie -At'],
{ input: sql, encoding: 'utf8', timeout: 35_000, maxBuffer: 4_000_000 })
if (result.error) throw result.error
if (result.status !== 0) {
  process.stderr.write(result.stderr)
  process.exit(result.status ?? 1)
}
for (const line of result.stdout.trim().split('\n')) JSON.parse(line)
process.stdout.write(result.stdout)
