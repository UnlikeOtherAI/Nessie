-- Run after the command exits. Only committed rows can satisfy these joins.
BEGIN READ ONLY;
SELECT json_build_object(
  'runId', r.id, 'deliveryId', d.id, 'jobId', j.id, 'messageId', m.id,
  'physicalStartId', physical.id, 'physicalStartAt', physical.created_at,
  'principal', d.manual_authority->'invokerOrigin'->>'userId', 'dedupeKey', d.dedupe_key,
  'threadId', m.thread_id, 'reply', m.content, 'attempt', j.attempt, 'stages', e.payload
)
FROM runs r
JOIN agent_trigger_deliveries d ON d.id = r.trigger_delivery_id AND d.source = 'manual'
JOIN independent_run_admission_receipts a ON a.run_id = r.id AND a.verified AND a.trigger_delivery_ids = ARRAY[d.id]
JOIN queue_jobs j ON j.run_id = r.id AND j.topic = 'run.execute' AND j.status = 'done'
JOIN messages m ON m.metadata->>'postedByRunId' = r.id::text AND m.thread_id = r.thread_id
  AND m.role = 'assistant' AND m.agent_id = r.agent_id
JOIN thread_stream_events physical ON physical.thread_id = r.thread_id AND physical.event_name = 'stream.start'
  AND physical.data->>'runId' = r.id::text AND physical.data->>'threadId' = r.thread_id::text
JOIN tasks t ON t.run_id = r.id
JOIN task_events e ON e.task_id = t.id AND e.event_type = 'run.stages'
WHERE r.status = 'completed' AND e.payload->>'outcome' = 'completed'
ORDER BY r.id;
COMMIT;
