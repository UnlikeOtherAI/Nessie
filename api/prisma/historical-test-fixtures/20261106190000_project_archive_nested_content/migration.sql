-- Child rows can change a ticket or document without updating its parent row.
-- Guard each owning project, including both homes of a shared board placement.
CREATE FUNCTION reject_archived_project_reference() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE row_data jsonb; owner_record record;
BEGIN
  FOR row_data IN SELECT value FROM jsonb_array_elements(
    CASE TG_OP WHEN 'INSERT' THEN jsonb_build_array(to_jsonb(NEW))
      WHEN 'DELETE' THEN jsonb_build_array(to_jsonb(OLD))
      ELSE jsonb_build_array(to_jsonb(OLD), to_jsonb(NEW)) END)
  LOOP
    FOR owner_record IN EXECUTE TG_ARGV[0] USING row_data LOOP
      IF owner_record.archived_at IS NOT NULL THEN
        RAISE EXCEPTION 'PROJECT_ARCHIVED' USING ERRCODE = 'P0001';
      END IF;
    END LOOP;
  END LOOP;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER project_archive_read_only BEFORE INSERT OR UPDATE OR DELETE ON task_board_placements
FOR EACH ROW EXECUTE FUNCTION reject_archived_project_reference(
  'SELECT id, archived_at FROM projects WHERE id IN (
    SELECT project_id FROM tasks WHERE id = ($1->>''task_id'')::uuid
    UNION SELECT project_id FROM boards WHERE id = ($1->>''board_id'')::uuid
  ) ORDER BY id FOR SHARE');

CREATE TRIGGER project_archive_read_only BEFORE INSERT OR UPDATE OR DELETE ON task_label_links
FOR EACH ROW EXECUTE FUNCTION reject_archived_project_reference(
  'SELECT id, archived_at FROM projects WHERE id IN (
    SELECT project_id FROM tasks WHERE id = ($1->>''task_id'')::uuid
  ) FOR SHARE');

CREATE TRIGGER project_archive_read_only BEFORE INSERT OR UPDATE OR DELETE ON knowledge_page_links
FOR EACH ROW EXECUTE FUNCTION reject_archived_project_reference(
  'SELECT id, archived_at FROM projects WHERE id IN (
    SELECT project_id FROM knowledge_pages WHERE id = ($1->>''source_page_id'')::uuid
  ) FOR SHARE');

CREATE TRIGGER project_archive_read_only BEFORE INSERT OR UPDATE OR DELETE ON knowledge_page_annotations
FOR EACH ROW EXECUTE FUNCTION reject_archived_project_reference(
  'SELECT id, archived_at FROM projects WHERE id IN (
    SELECT project_id FROM knowledge_pages WHERE id = ($1->>''page_id'')::uuid
  ) FOR SHARE');

CREATE TRIGGER project_archive_read_only BEFORE INSERT OR UPDATE OR DELETE ON knowledge_page_annotation_reactions
FOR EACH ROW EXECUTE FUNCTION reject_archived_project_reference(
  'SELECT id, archived_at FROM projects WHERE id IN (
    SELECT p.project_id FROM knowledge_page_annotations a JOIN knowledge_pages p ON p.id = a.page_id
    WHERE a.id = ($1->>''annotation_id'')::uuid
  ) FOR SHARE');

-- Retention must protect the original bytes as well as the dataset row,
-- including a refresh worker from the previous release during deployment.
CREATE FUNCTION reject_archived_dashboard_dataset_bytes() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM w.id FROM dashboard_widgets w
    JOIN dashboard_datasets d ON d.id = w.archived_project_dataset_id
    WHERE d.attachment_id = OLD.id FOR SHARE OF w, d;
  IF FOUND THEN
    RAISE EXCEPTION 'PROJECT_ARCHIVED' USING ERRCODE = 'P0001';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER archived_dashboard_dataset_bytes BEFORE UPDATE OR DELETE ON attachments
FOR EACH ROW EXECUTE FUNCTION reject_archived_dashboard_dataset_bytes();
