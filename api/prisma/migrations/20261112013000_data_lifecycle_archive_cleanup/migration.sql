-- A transaction-scoped, single-use permit for a reviewed UOA label normalization.
-- It cannot authorize a general archived write, unarchive a project, or alter audit logs.
CREATE TABLE uoa_archive_cleanup_receipts (
  id BIGSERIAL PRIMARY KEY,
  relation_name TEXT NOT NULL CHECK (relation_name IN ('messages', 'channels')),
  row_id UUID NOT NULL,
  before_digest TEXT NOT NULL CHECK (before_digest ~ '^[a-f0-9]{64}$'),
  reviewed_digest TEXT NOT NULL CHECK (reviewed_digest ~ '^[a-f0-9]{64}$'),
  normalized_value TEXT NOT NULL CHECK (normalized_value IN ('Missed call', 'Direct Message', 'Private chat')),
  transaction_id BIGINT NOT NULL DEFAULT txid_current(),
  consumed BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE FUNCTION consume_uoa_archive_cleanup_permit(relation_name TEXT, previous JSONB, replacement JSONB)
RETURNS BOOLEAN LANGUAGE plpgsql AS $$
DECLARE field_name TEXT; receipt_id BIGINT;
BEGIN
  field_name := CASE relation_name WHEN 'messages' THEN 'content' WHEN 'channels' THEN 'label' END;
  IF field_name IS NULL OR (previous - field_name) IS DISTINCT FROM (replacement - field_name) THEN RETURN false; END IF;
  IF relation_name = 'messages' AND (replacement->>'content' <> 'Missed call'
    OR previous #>> '{metadata,kind}' IS DISTINCT FROM 'call_missed') THEN RETURN false; END IF;
  IF relation_name = 'channels' AND (replacement->>'label' NOT IN ('Direct Message', 'Private chat')
    OR previous->>'type' IS DISTINCT FROM 'dm' OR previous->>'system_channel_type' IS NOT NULL) THEN RETURN false; END IF;
  UPDATE uoa_archive_cleanup_receipts r SET consumed = true
    WHERE r.id = (SELECT p.id FROM uoa_archive_cleanup_receipts p
      WHERE p.relation_name = consume_uoa_archive_cleanup_permit.relation_name
        AND p.row_id = (previous->>'id')::uuid AND p.transaction_id = txid_current() AND NOT p.consumed
        AND p.before_digest = encode(sha256(convert_to(previous->>field_name, 'UTF8')), 'hex')
        AND p.normalized_value = replacement->>field_name ORDER BY p.id LIMIT 1)
    RETURNING r.id INTO receipt_id;
  RETURN receipt_id IS NOT NULL;
END $$;

CREATE FUNCTION normalize_uoa_copied_label(
  relation_name TEXT, row_id UUID, expected_digest TEXT, normalized_value TEXT, reviewed_digest TEXT
) RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE current_value TEXT; bound_org TEXT; receipt_id BIGINT;
BEGIN
  IF relation_name = 'messages' AND normalized_value = 'Missed call' THEN
    SELECT m.content, o.external_org_id INTO current_value, bound_org
      FROM messages m JOIN threads t ON t.id = m.thread_id JOIN channels c ON c.id = t.channel_id
      JOIN organizations o ON o.id = c.organization_id
      WHERE m.id = row_id AND m.metadata->>'kind' = 'call_missed' FOR UPDATE OF m;
  ELSIF relation_name = 'channels' AND normalized_value IN ('Direct Message', 'Private chat') THEN
    SELECT c.label, o.external_org_id INTO current_value, bound_org
      FROM channels c JOIN organizations o ON o.id = c.organization_id
      WHERE c.id = row_id AND c.type = 'dm' AND c.system_channel_type IS NULL FOR UPDATE OF c;
  ELSE
    RAISE EXCEPTION 'UOA_CLEANUP_FIELD_REFUSED';
  END IF;
  IF bound_org IS NULL OR current_value IS NULL
    OR encode(sha256(convert_to(current_value, 'UTF8')), 'hex') IS DISTINCT FROM expected_digest THEN
    RAISE EXCEPTION 'UOA_CLEANUP_ROW_CHANGED';
  END IF;
  INSERT INTO uoa_archive_cleanup_receipts(relation_name, row_id, before_digest, reviewed_digest, normalized_value)
    VALUES (relation_name, row_id, expected_digest, reviewed_digest, normalized_value) RETURNING id INTO receipt_id;
  IF relation_name = 'messages' THEN
    UPDATE messages SET content = normalized_value WHERE id = row_id;
  ELSE
    UPDATE channels SET label = normalized_value WHERE id = row_id;
  END IF;
  IF NOT (SELECT consumed FROM uoa_archive_cleanup_receipts WHERE id = receipt_id) THEN
    RAISE EXCEPTION 'UOA_CLEANUP_PERMIT_NOT_CONSUMED';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION reject_archived_project_content() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE row_data jsonb; project_id uuid; archived_at timestamp; query_text text;
BEGIN
  IF TG_OP = 'UPDATE' AND consume_uoa_archive_cleanup_permit(TG_TABLE_NAME, to_jsonb(OLD), to_jsonb(NEW)) THEN
    RETURN NEW;
  END IF;
  FOR row_data IN SELECT value FROM jsonb_array_elements(
    CASE TG_OP WHEN 'INSERT' THEN jsonb_build_array(to_jsonb(NEW))
      WHEN 'DELETE' THEN jsonb_build_array(to_jsonb(OLD))
      ELSE jsonb_build_array(to_jsonb(OLD), to_jsonb(NEW)) END)
  LOOP
    query_text := CASE TG_TABLE_NAME
    WHEN 'boards' THEN 'SELECT id, archived_at FROM projects WHERE id = ($1->>''project_id'')::uuid FOR SHARE'
    WHEN 'board_columns' THEN 'SELECT p1.id, p1.archived_at FROM boards p0 JOIN projects p1 ON p1.id = p0.project_id WHERE p0.id = ($1->>''board_id'')::uuid FOR SHARE OF p1'
    WHEN 'board_watchers' THEN 'SELECT p1.id, p1.archived_at FROM boards p0 JOIN projects p1 ON p1.id = p0.project_id WHERE p0.id = ($1->>''board_id'')::uuid FOR SHARE OF p1'
    WHEN 'board_sources' THEN 'SELECT id, archived_at FROM projects WHERE id = ($1->>''project_id'')::uuid FOR SHARE'
    WHEN 'tasks' THEN 'SELECT id, archived_at FROM projects WHERE id = ($1->>''project_id'')::uuid FOR SHARE'
    WHEN 'task_comments' THEN 'SELECT p1.id, p1.archived_at FROM tasks p0 JOIN projects p1 ON p1.id = p0.project_id WHERE p0.id = ($1->>''task_id'')::uuid FOR SHARE OF p1'
    WHEN 'task_checklists' THEN 'SELECT p1.id, p1.archived_at FROM tasks p0 JOIN projects p1 ON p1.id = p0.project_id WHERE p0.id = ($1->>''task_id'')::uuid FOR SHARE OF p1'
    WHEN 'task_checklist_steps' THEN 'SELECT p2.id, p2.archived_at FROM task_checklists p0 JOIN tasks p1 ON p1.id = p0.task_id JOIN projects p2 ON p2.id = p1.project_id WHERE p0.id = ($1->>''checklist_id'')::uuid FOR SHARE OF p2'
    WHEN 'task_labels' THEN 'SELECT id, archived_at FROM projects WHERE id = ($1->>''project_id'')::uuid FOR SHARE'
    WHEN 'task_types' THEN 'SELECT id, archived_at FROM projects WHERE id = ($1->>''project_id'')::uuid FOR SHARE'
    WHEN 'task_field_definitions' THEN 'SELECT id, archived_at FROM projects WHERE id = ($1->>''project_id'')::uuid FOR SHARE'
    WHEN 'task_document_links' THEN 'SELECT p1.id, p1.archived_at FROM tasks p0 JOIN projects p1 ON p1.id = p0.project_id WHERE p0.id = ($1->>''task_id'')::uuid FOR SHARE OF p1'
    WHEN 'iterations' THEN 'SELECT id, archived_at FROM projects WHERE id = ($1->>''project_id'')::uuid FOR SHARE'
    WHEN 'channels' THEN 'SELECT id, archived_at FROM projects WHERE id = ($1->>''project_id'')::uuid FOR SHARE'
    WHEN 'threads' THEN 'SELECT p1.id, p1.archived_at FROM channels p0 JOIN projects p1 ON p1.id = p0.project_id WHERE p0.id = ($1->>''channel_id'')::uuid FOR SHARE OF p1'
    WHEN 'messages' THEN 'SELECT p2.id, p2.archived_at FROM threads p0 JOIN channels p1 ON p1.id = p0.channel_id JOIN projects p2 ON p2.id = p1.project_id WHERE p0.id = ($1->>''thread_id'')::uuid FOR SHARE OF p2'
    WHEN 'message_reactions' THEN 'SELECT p3.id, p3.archived_at FROM messages p0 JOIN threads p1 ON p1.id = p0.thread_id JOIN channels p2 ON p2.id = p1.channel_id JOIN projects p3 ON p3.id = p2.project_id WHERE p0.id = ($1->>''message_id'')::uuid FOR SHARE OF p3'
    WHEN 'knowledge_spaces' THEN 'SELECT id, archived_at FROM projects WHERE id = ($1->>''project_id'')::uuid FOR SHARE'
    WHEN 'knowledge_space_members' THEN 'SELECT p1.id, p1.archived_at FROM knowledge_spaces p0 JOIN projects p1 ON p1.id = p0.project_id WHERE p0.id = ($1->>''space_id'')::uuid FOR SHARE OF p1'
    WHEN 'knowledge_pages' THEN 'SELECT id, archived_at FROM projects WHERE id = ($1->>''project_id'')::uuid FOR SHARE'
    WHEN 'knowledge_page_versions' THEN 'SELECT p1.id, p1.archived_at FROM knowledge_pages p0 JOIN projects p1 ON p1.id = p0.project_id WHERE p0.id = ($1->>''page_id'')::uuid FOR SHARE OF p1'
    WHEN 'dashboards' THEN 'SELECT id, archived_at FROM projects WHERE id = ($1->>''project_id'')::uuid FOR SHARE'
    WHEN 'dashboard_widgets' THEN 'SELECT p1.id, p1.archived_at FROM dashboards p0 JOIN projects p1 ON p1.id = p0.project_id WHERE p0.id = ($1->>''dashboard_id'')::uuid FOR SHARE OF p1'
    WHEN 'dashboard_versions' THEN 'SELECT p1.id, p1.archived_at FROM dashboards p0 JOIN projects p1 ON p1.id = p0.project_id WHERE p0.id = ($1->>''dashboard_id'')::uuid FOR SHARE OF p1'
    WHEN 'dashboard_deltas' THEN 'SELECT p1.id, p1.archived_at FROM dashboards p0 JOIN projects p1 ON p1.id = p0.project_id WHERE p0.id = ($1->>''dashboard_id'')::uuid FOR SHARE OF p1'
    END;
    EXECUTE query_text INTO project_id, archived_at USING row_data;
    IF archived_at IS NOT NULL THEN
      RAISE EXCEPTION 'PROJECT_ARCHIVED' USING ERRCODE = 'P0001';
    END IF;
  END LOOP;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
