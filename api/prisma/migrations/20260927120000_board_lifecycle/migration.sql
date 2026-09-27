-- Sources have a stable home, independent of the project's current default.
ALTER TABLE boards ADD COLUMN archived_at TIMESTAMP(3);
ALTER TABLE board_sources ADD COLUMN board_id UUID;
UPDATE board_sources s SET board_id = b.id
FROM boards b WHERE b.project_id = s.project_id AND b.is_default;
-- Existing imported tickets must stop following later default-board changes too.
UPDATE tasks t SET board_id = s.board_id
FROM task_external_links l JOIN board_sources s ON s.id = l.source_id
WHERE l.task_id = t.id AND t.board_id IS NULL AND t.project_id = s.project_id;
ALTER TABLE board_sources ADD CONSTRAINT board_sources_board_id_fkey
  FOREIGN KEY (board_id) REFERENCES boards(id) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE boards ADD CONSTRAINT boards_archived_not_default
  CHECK (archived_at IS NULL OR NOT is_default);

-- Keep legacy/machine callers board-stable, and refuse foreign or archived
-- destinations at the storage boundary, not only through the HTTP form.
CREATE FUNCTION bind_board_source_home() RETURNS TRIGGER AS $$
DECLARE home boards%ROWTYPE;
BEGIN
  PERFORM 1 FROM projects WHERE id = NEW.project_id FOR UPDATE;
  IF NEW.board_id IS NULL THEN
    SELECT * INTO home FROM boards WHERE project_id = NEW.project_id AND is_default;
    NEW.board_id := home.id;
  ELSE
    SELECT * INTO home FROM boards WHERE id = NEW.board_id;
  END IF;
  IF home.id IS NOT NULL THEN
    IF home.project_id <> NEW.project_id OR home.organization_id <> NEW.organization_id THEN
      RAISE EXCEPTION 'BOARD_TARGET_INVALID';
    END IF;
    IF home.archived_at IS NOT NULL THEN
      IF TG_OP = 'INSERT' OR NEW.board_id IS DISTINCT FROM OLD.board_id THEN
        RAISE EXCEPTION 'BOARD_ARCHIVED';
      END IF;
      NEW.health_state := 'paused';
      NEW.write_mode := 'read_only';
      NEW.claimed_at := NULL;
      NEW.next_run_at := NULL;
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER board_sources_bind_home BEFORE INSERT OR UPDATE ON board_sources
FOR EACH ROW EXECUTE FUNCTION bind_board_source_home();

-- Every task writer (including an already running worker) serializes against
-- removal. Archived board snapshots cannot be changed through another API.
CREATE FUNCTION protect_archived_board_tasks() RETURNS TRIGGER AS $$
DECLARE project UUID; old_board UUID; new_board UUID;
BEGIN
  project := CASE WHEN TG_OP = 'DELETE' THEN OLD.project_id ELSE NEW.project_id END;
  PERFORM 1 FROM projects WHERE id = project FOR UPDATE;
  IF TG_OP <> 'INSERT' THEN old_board := OLD.board_id; END IF;
  IF TG_OP <> 'DELETE' THEN new_board := NEW.board_id; END IF;
  IF EXISTS (SELECT 1 FROM projects WHERE id = project) AND EXISTS (SELECT 1 FROM boards WHERE id IN (old_board, new_board) AND archived_at IS NOT NULL) THEN
    RAISE EXCEPTION 'BOARD_ARCHIVED';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER tasks_protect_archived_board BEFORE INSERT OR UPDATE OR DELETE ON tasks
FOR EACH ROW EXECUTE FUNCTION protect_archived_board_tasks();

-- Comments and assets have their own sync lanes; freezing only task.status
-- would leave these lanes mutating an archived snapshot.
CREATE FUNCTION protect_archived_board_task_children() RETURNS TRIGGER AS $$
DECLARE old_ticket UUID; new_ticket UUID;
BEGIN
  IF TG_OP <> 'INSERT' THEN old_ticket := OLD.task_id; END IF;
  IF TG_OP <> 'DELETE' THEN new_ticket := NEW.task_id; END IF;
  PERFORM 1 FROM projects WHERE id IN (
    SELECT project_id FROM tasks WHERE id IN (old_ticket, new_ticket)
  ) ORDER BY id FOR UPDATE;
  IF EXISTS (
    SELECT 1 FROM tasks t JOIN boards b ON b.id = t.board_id JOIN projects p ON p.id = t.project_id
    WHERE t.id IN (old_ticket, new_ticket) AND b.archived_at IS NOT NULL
  ) THEN RAISE EXCEPTION 'BOARD_ARCHIVED'; END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER task_comments_protect_archived_board BEFORE INSERT OR UPDATE OR DELETE ON task_comments
FOR EACH ROW EXECUTE FUNCTION protect_archived_board_task_children();
CREATE TRIGGER task_external_assets_protect_archived_board BEFORE INSERT OR UPDATE OR DELETE ON task_external_assets
FOR EACH ROW EXECUTE FUNCTION protect_archived_board_task_children();
CREATE TRIGGER task_external_links_protect_archived_board BEFORE INSERT OR UPDATE OR DELETE ON task_external_links
FOR EACH ROW EXECUTE FUNCTION protect_archived_board_task_children();
CREATE TRIGGER task_label_links_protect_archived_board BEFORE INSERT OR UPDATE OR DELETE ON task_label_links
FOR EACH ROW EXECUTE FUNCTION protect_archived_board_task_children();

CREATE TRIGGER task_checklists_protect_archived_board BEFORE INSERT OR UPDATE OR DELETE ON task_checklists
FOR EACH ROW EXECUTE FUNCTION protect_archived_board_task_children();
CREATE TRIGGER task_board_placements_protect_archived_board BEFORE INSERT OR UPDATE OR DELETE ON task_board_placements
FOR EACH ROW EXECUTE FUNCTION protect_archived_board_task_children();

CREATE FUNCTION protect_archived_board_checklist_steps() RETURNS TRIGGER AS $$
DECLARE old_checklist UUID; new_checklist UUID;
BEGIN
  IF TG_OP <> 'INSERT' THEN old_checklist := OLD.checklist_id; END IF;
  IF TG_OP <> 'DELETE' THEN new_checklist := NEW.checklist_id; END IF;
  PERFORM 1 FROM projects WHERE id IN (
    SELECT t.project_id FROM tasks t JOIN task_checklists c ON c.task_id = t.id
    WHERE c.id IN (old_checklist, new_checklist)
  ) ORDER BY id FOR UPDATE;
  IF EXISTS (
    SELECT 1 FROM task_checklists c JOIN tasks t ON t.id = c.task_id
    JOIN boards b ON b.id = t.board_id JOIN projects p ON p.id = t.project_id
    WHERE c.id IN (old_checklist, new_checklist) AND b.archived_at IS NOT NULL
  ) THEN RAISE EXCEPTION 'BOARD_ARCHIVED'; END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER task_checklist_steps_protect_archived_board BEFORE INSERT OR UPDATE OR DELETE ON task_checklist_steps
FOR EACH ROW EXECUTE FUNCTION protect_archived_board_checklist_steps();

CREATE FUNCTION protect_archived_board_structure() RETURNS TRIGGER AS $$
DECLARE old_board UUID; new_board UUID;
BEGIN
  IF TG_OP <> 'INSERT' THEN old_board := OLD.board_id; END IF;
  IF TG_OP <> 'DELETE' THEN new_board := NEW.board_id; END IF;
  PERFORM 1 FROM projects WHERE id IN (
    SELECT project_id FROM boards WHERE id IN (old_board, new_board)
  ) ORDER BY id FOR UPDATE;
  IF EXISTS (
    SELECT 1 FROM boards b JOIN projects p ON p.id = b.project_id
    WHERE b.id IN (old_board, new_board) AND b.archived_at IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'BOARD_ARCHIVED';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER board_columns_protect_archive BEFORE INSERT OR UPDATE OR DELETE ON board_columns
FOR EACH ROW EXECUTE FUNCTION protect_archived_board_structure();
CREATE TRIGGER task_labels_protect_archive BEFORE INSERT OR UPDATE OR DELETE ON task_labels
FOR EACH ROW EXECUTE FUNCTION protect_archived_board_structure();
CREATE TRIGGER board_watchers_protect_archive BEFORE INSERT OR UPDATE OR DELETE ON board_watchers
FOR EACH ROW EXECUTE FUNCTION protect_archived_board_structure();
