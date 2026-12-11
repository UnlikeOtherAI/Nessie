-- Ticket evals (docs/standards/ticket-activity.md → "Ticket evals"): how a
-- ticket is judged done, as ordered tick boxes with a description and links.
-- They follow the ticket: deleted with it, read-only on an archived board or
-- in an archived project, exactly as its Checklist is.

CREATE TABLE "task_evals" (
    "id" UUID NOT NULL,
    "task_id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "sequence" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "links" JSONB NOT NULL DEFAULT '[]',
    "checked_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "task_evals_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "task_evals_task_id_sequence_key" ON "task_evals"("task_id", "sequence");
CREATE INDEX "task_evals_organization_id_idx" ON "task_evals"("organization_id");

ALTER TABLE "task_evals" ADD CONSTRAINT "task_evals_task_id_fkey"
  FOREIGN KEY ("task_id") REFERENCES "tasks"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "task_evals" ADD CONSTRAINT "task_evals_organization_id_fkey"
  FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- The archived-project guard dispatches on the table name; it learns this one.
CREATE OR REPLACE FUNCTION public.reject_archived_project_content() RETURNS trigger
    LANGUAGE plpgsql
    AS $_$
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
    WHEN 'task_evals' THEN 'SELECT p1.id, p1.archived_at FROM tasks p0 JOIN projects p1 ON p1.id = p0.project_id WHERE p0.id = ($1->>''task_id'')::uuid FOR SHARE OF p1'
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
END $_$;

CREATE TRIGGER task_evals_protect_archived_board BEFORE INSERT OR DELETE OR UPDATE ON public.task_evals
  FOR EACH ROW EXECUTE FUNCTION public.protect_archived_board_task_children();
CREATE TRIGGER z_project_archive_read_only BEFORE INSERT OR DELETE OR UPDATE ON public.task_evals
  FOR EACH ROW EXECUTE FUNCTION public.reject_archived_project_content();
