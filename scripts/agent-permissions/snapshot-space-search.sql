BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SELECT json_build_object('observedAt', statement_timestamp(), 'database', current_database(),
  'readOnly', current_setting('transaction_read_only'), 'rows', coalesce(json_agg(snapshot ORDER BY snapshot.run), '[]'))
FROM (
  SELECT r.id AS run, m.id AS reply, m.content, m.created_at AS committed_row_created_at,
    m.thread_id AS thread, m.agent_id AS agent, c.id AS control, c.user_id AS owner,
    c.content AS control_text, NOT EXISTS (
      SELECT 1 FROM message_basis_scopes b WHERE b.message_id = c.id
    ) AS control_has_no_basis, (
      SELECT json_agg(json_build_object('scopeType', b.scope_type, 'scopeId', b.scope_id) ORDER BY b.scope_id)
      FROM message_basis_scopes b WHERE b.message_id = m.id
    ) AS basis
  FROM runs r
  JOIN messages m ON m.thread_id = r.thread_id AND m.client_message_id = 'run-reply:' || r.id::text
  JOIN messages c ON c.thread_id = r.thread_id AND c.role = 'user'
  WHERE r.status = 'completed' AND m.role = 'assistant'
) snapshot;
COMMIT;
