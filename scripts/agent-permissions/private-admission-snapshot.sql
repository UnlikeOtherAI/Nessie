BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL TIME ZONE 'UTC';
SELECT jsonb_build_object(
  'at', statement_timestamp(), 'database', current_database(), 'role', current_user,
  'readOnly', current_setting('transaction_read_only'),
  'canWrite', EXISTS(SELECT FROM unnest(ARRAY['agent_triggers','agent_trigger_deliveries',
    'runs','independent_run_admission_receipts','thread_stream_events','queue_jobs','run_thread_pending_messages']) tab(name)
    WHERE has_table_privilege(current_user, 'public.' || name,'INSERT,UPDATE,DELETE,TRUNCATE')),
  'triggers', (SELECT jsonb_agg(to_jsonb(v) ORDER BY id) FROM
    (SELECT id, agent_id, target_thread_id, enabled, status, type, launch_revision, next_run_at,
      config->>'createdByUserId' AS owner, config->'launchOrigin' AS origin FROM agent_triggers) v),
  'deliveries', (SELECT jsonb_agg(to_jsonb(v) ORDER BY id) FROM
    (SELECT id, trigger_id, source, status, launch_revision, dedupe_key, manual_authority,
       result->>'reason' AS reason FROM agent_trigger_deliveries) v),
  'runs', (SELECT jsonb_agg(to_jsonb(v) ORDER BY id) FROM
    (SELECT id, agent_id, thread_id, trigger_delivery_id, status, authorization_origin->'actor' AS actor,
      authorization_origin#>>'{actionContext,effectiveUserId}' AS effective_user,
      authorization_origin#>>'{actionContext,requestId}' AS request,
      authorization_origin#>>'{tenant,teamId}' AS team FROM runs) v),
  'admissions', (SELECT jsonb_agg(jsonb_build_object('run',run_id,'verified',verified,
    'deliveries',trigger_delivery_ids,'nested',nested_lineage) ORDER BY run_id) FROM independent_run_admission_receipts),
  'starts', (SELECT jsonb_agg(jsonb_build_object('sequence',id,'thread',thread_id,'run',data->>'runId') ORDER BY id)
    FROM thread_stream_events WHERE event_name='stream.start'),
  'jobs', (SELECT jsonb_agg(jsonb_build_object('id',id,'run',run_id,'status',status) ORDER BY id)
    FROM queue_jobs WHERE topic='run.execute'),
  'pending', (SELECT count(*) FROM run_thread_pending_messages)
);
COMMIT;
