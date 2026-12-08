-- Runs parked by the pre-Investigate worker could not consume selected chart
-- or search evidence. Capture its committed notes BEFORE the first migration
-- of the release that can do so. A database already on that release cannot
-- attest the writer of an array, including an empty array. Leave those alone.
DO $cutover$
BEGIN
  IF to_regclass('message_reference_lists') IS NOT NULL THEN
    RETURN;
  END IF;

  -- Include any base worker already committing its checkpoint and event.
  LOCK TABLE run_checkpoints IN SHARE ROW EXCLUSIVE MODE;
  UPDATE run_checkpoints c
     SET sources = jsonb_build_object('version', 1, 'links', c.sources, 'investigationReceipts', '[]'::jsonb)
   WHERE c.reason <> 'crash' AND jsonb_typeof(c.sources) = 'array'
     AND NOT EXISTS (
       SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(c.sources) = 'array'
                                              THEN c.sources ELSE '[]'::jsonb END) link
        WHERE jsonb_typeof(link->'url') IS DISTINCT FROM 'string'
           OR (link ? 'title' AND jsonb_typeof(link->'title') IS DISTINCT FROM 'string')
     )
     -- persistRunCheckpoint in 1ad8c689ea wrote this exact event in the
     -- transaction that wrote the narrative. A crash-only row did not.
     AND EXISTS (
       SELECT 1 FROM task_events e JOIN tasks t ON t.id = e.task_id
        WHERE t.run_id = c.run_id AND e.task_id = c.task_id AND e.event_type = 'run.checkpointed'
          AND e.payload @> jsonb_build_object('checkpointId', c.id, 'runId', c.run_id,
                                             'generation', c.generation, 'reason', c.reason)
     );
END
$cutover$;
