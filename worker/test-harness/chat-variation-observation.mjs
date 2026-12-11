import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

export const observerEvents = name => readFileSync(join(process.env.ORDINARY_CHAT_OUTPUT ?? '/out', 'observer', name + '.ndjson'), 'utf8')
  .trim().split('\n').filter(Boolean).map(JSON.parse)

export async function observeConversation(reader, threadId) {
  const runs = await reader.$queryRaw`
    SELECT r.id, r.agent_id, r.trigger_message_id, r.status, r.started_at, r.principal_user_id,
      r.authorization_origin #>> '{actor,actorId}' AS actor, r.authorization_origin #>> '{tenant,teamId}' AS team,
      r.trigger_delivery_id, p.verified, p.trigger_delivery_ids, p.nested_lineage,
      (SELECT jsonb_agg(jsonb_build_object('id',d.id,'trigger',d.trigger_id,'source',d.source,'occurrence',d.payload,
          'configuredBy',t.config->>'createdByUserId','revision',d.launch_revision,'currentRevision',t.launch_revision))
        FROM agent_trigger_deliveries d JOIN agent_triggers t ON t.id=d.trigger_id
        WHERE d.id=ANY(p.trigger_delivery_ids)) AS deliveries,
      (SELECT jsonb_agg(jsonb_build_object('id',e.id::text,'at',e.created_at,'run',e.data->>'runId'))
        FROM thread_stream_events e WHERE e.thread_id=r.thread_id AND e.event_name='stream.start'
        AND e.data->>'runId'=r.id::text) AS starts,
      (SELECT jsonb_agg(jsonb_build_object('id',tc.id,'at',tc.started_at,'output',tc.output_preview))
        FROM tool_calls tc WHERE tc.run_id=r.id AND tc.tool_name='kb_page_read') AS reads,
      (SELECT jsonb_agg(jsonb_build_object('at',e.created_at,'event',e.payload)) FROM task_events e
        WHERE e.event_type='run.steered' AND e.payload->>'runId'=r.id::text) AS steers
    FROM runs r LEFT JOIN independent_run_admission_receipts p ON p.run_id=r.id
    WHERE r.thread_id=${threadId}::uuid ORDER BY r.id`
  return runs
}

export async function observeGrant(reader, spaceId) {
  return (await reader.knowledgeSpaceMember.findMany({ where: { spaceId }, orderBy: { userId: 'asc' },
    select: { userId: true } })).map(row => row.userId)
}

export async function checkObserver(reader) {
  const [row] = await reader.$queryRaw`SELECT current_user AS role, current_setting('transaction_read_only') AS ro,
    has_table_privilege(current_user,'runs','UPDATE') AS writable`
  assert.deepEqual(row, { role: 'conversation_reader', ro: 'on', writable: false })
  return row
}
