ALTER TABLE projects ADD COLUMN archived_at TIMESTAMP(3);
ALTER TABLE dashboard_widgets ADD COLUMN archived_project_source JSONB;
ALTER TABLE dashboard_widgets ADD COLUMN archived_project_dataset_id UUID REFERENCES dashboard_datasets(id) ON DELETE RESTRICT;
CREATE INDEX dashboard_widgets_archived_project_dataset_idx ON dashboard_widgets(archived_project_dataset_id);

-- Lock both the old and new project, including nested and background writes.
CREATE FUNCTION reject_archived_project_content() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE row_data jsonb; project_id uuid; archived_at timestamp; query_text text;
BEGIN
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
CREATE TRIGGER project_archive_read_only BEFORE INSERT OR UPDATE OR DELETE ON boards
FOR EACH ROW EXECUTE FUNCTION reject_archived_project_content();
CREATE TRIGGER project_archive_read_only BEFORE INSERT OR UPDATE OR DELETE ON board_columns
FOR EACH ROW EXECUTE FUNCTION reject_archived_project_content();
CREATE TRIGGER project_archive_read_only BEFORE INSERT OR UPDATE OR DELETE ON board_watchers
FOR EACH ROW EXECUTE FUNCTION reject_archived_project_content();
CREATE TRIGGER project_archive_read_only BEFORE INSERT OR UPDATE OR DELETE ON board_sources
FOR EACH ROW EXECUTE FUNCTION reject_archived_project_content();
CREATE TRIGGER project_archive_read_only BEFORE INSERT OR UPDATE OR DELETE ON tasks
FOR EACH ROW EXECUTE FUNCTION reject_archived_project_content();
CREATE TRIGGER project_archive_read_only BEFORE INSERT OR UPDATE OR DELETE ON task_comments
FOR EACH ROW EXECUTE FUNCTION reject_archived_project_content();
CREATE TRIGGER project_archive_read_only BEFORE INSERT OR UPDATE OR DELETE ON task_checklists
FOR EACH ROW EXECUTE FUNCTION reject_archived_project_content();
CREATE TRIGGER project_archive_read_only BEFORE INSERT OR UPDATE OR DELETE ON task_checklist_steps
FOR EACH ROW EXECUTE FUNCTION reject_archived_project_content();
CREATE TRIGGER project_archive_read_only BEFORE INSERT OR UPDATE OR DELETE ON task_labels
FOR EACH ROW EXECUTE FUNCTION reject_archived_project_content();
CREATE TRIGGER project_archive_read_only BEFORE INSERT OR UPDATE OR DELETE ON task_types
FOR EACH ROW EXECUTE FUNCTION reject_archived_project_content();
CREATE TRIGGER project_archive_read_only BEFORE INSERT OR UPDATE OR DELETE ON task_field_definitions
FOR EACH ROW EXECUTE FUNCTION reject_archived_project_content();
CREATE TRIGGER project_archive_read_only BEFORE INSERT OR UPDATE OR DELETE ON task_document_links
FOR EACH ROW EXECUTE FUNCTION reject_archived_project_content();
CREATE TRIGGER project_archive_read_only BEFORE INSERT OR UPDATE OR DELETE ON iterations
FOR EACH ROW EXECUTE FUNCTION reject_archived_project_content();
CREATE TRIGGER project_archive_read_only BEFORE INSERT OR UPDATE OR DELETE ON channels
FOR EACH ROW EXECUTE FUNCTION reject_archived_project_content();
CREATE TRIGGER project_archive_read_only BEFORE INSERT OR UPDATE OR DELETE ON threads
FOR EACH ROW EXECUTE FUNCTION reject_archived_project_content();
CREATE TRIGGER project_archive_read_only BEFORE INSERT OR UPDATE OR DELETE ON messages
FOR EACH ROW EXECUTE FUNCTION reject_archived_project_content();
CREATE TRIGGER project_archive_read_only BEFORE INSERT OR UPDATE OR DELETE ON message_reactions
FOR EACH ROW EXECUTE FUNCTION reject_archived_project_content();
CREATE TRIGGER project_archive_read_only BEFORE INSERT OR UPDATE OR DELETE ON knowledge_spaces
FOR EACH ROW EXECUTE FUNCTION reject_archived_project_content();
CREATE TRIGGER project_archive_read_only BEFORE INSERT OR UPDATE OR DELETE ON knowledge_space_members
FOR EACH ROW EXECUTE FUNCTION reject_archived_project_content();
CREATE TRIGGER project_archive_read_only BEFORE INSERT OR UPDATE OR DELETE ON knowledge_pages
FOR EACH ROW EXECUTE FUNCTION reject_archived_project_content();
CREATE TRIGGER project_archive_read_only BEFORE INSERT OR UPDATE OR DELETE ON knowledge_page_versions
FOR EACH ROW EXECUTE FUNCTION reject_archived_project_content();
CREATE TRIGGER project_archive_read_only BEFORE INSERT OR UPDATE OR DELETE ON dashboards
FOR EACH ROW EXECUTE FUNCTION reject_archived_project_content();
CREATE TRIGGER project_archive_read_only BEFORE INSERT OR UPDATE OR DELETE ON dashboard_widgets
FOR EACH ROW EXECUTE FUNCTION reject_archived_project_content();
CREATE TRIGGER project_archive_read_only BEFORE INSERT OR UPDATE OR DELETE ON dashboard_versions
FOR EACH ROW EXECUTE FUNCTION reject_archived_project_content();
CREATE TRIGGER project_archive_read_only BEFORE INSERT OR UPDATE OR DELETE ON dashboard_deltas
FOR EACH ROW EXECUTE FUNCTION reject_archived_project_content();

CREATE FUNCTION reject_archived_project_changes() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.archived_at IS NOT NULL AND (TG_OP = 'DELETE' OR
    (to_jsonb(OLD) - 'archived_at' - 'updated_at') IS DISTINCT FROM
    (to_jsonb(NEW) - 'archived_at' - 'updated_at')) THEN
    RAISE EXCEPTION 'PROJECT_ARCHIVED' USING ERRCODE = 'P0001';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER archived_project_changes BEFORE UPDATE OR DELETE ON projects
FOR EACH ROW EXECUTE FUNCTION reject_archived_project_changes();

-- Attachment links are application-owned pointers rather than Prisma relations.
CREATE FUNCTION reject_archived_project_attachment() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE row_data jsonb; owner_id uuid; owner_archived timestamp;
BEGIN
  FOR row_data IN SELECT value FROM jsonb_array_elements(
    CASE TG_OP WHEN 'INSERT' THEN jsonb_build_array(to_jsonb(NEW))
      WHEN 'DELETE' THEN jsonb_build_array(to_jsonb(OLD))
      ELSE jsonb_build_array(to_jsonb(OLD), to_jsonb(NEW)) END)
  LOOP
    FOR owner_id IN
      SELECT t.project_id FROM tasks t WHERE t.id = (row_data->>'task_id')::uuid
      UNION SELECT p.project_id FROM knowledge_pages p WHERE p.id = (row_data->>'knowledge_page_id')::uuid
      UNION SELECT c.project_id FROM messages m JOIN threads t ON t.id = m.thread_id
        JOIN channels c ON c.id = t.channel_id WHERE m.id = (row_data->>'message_id')::uuid
    LOOP
      SELECT archived_at INTO owner_archived FROM projects WHERE id = owner_id FOR SHARE;
      IF owner_archived IS NOT NULL THEN
        RAISE EXCEPTION 'PROJECT_ARCHIVED' USING ERRCODE = 'P0001';
      END IF;
    END LOOP;
  END LOOP;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER archived_project_attachment BEFORE INSERT OR UPDATE OR DELETE ON attachments
FOR EACH ROW EXECUTE FUNCTION reject_archived_project_attachment();
