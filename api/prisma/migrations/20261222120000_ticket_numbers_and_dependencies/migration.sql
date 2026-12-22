-- Project abbreviations, ticket numbers and ticket dependencies
-- (docs/standards/ticket-numbers-and-dependencies.md).
--
-- Both identifiers are assigned by triggers, not by the application: more than
-- twenty places write tickets, and the previous release's replicas keep
-- writing while this one rolls out.
BEGIN;

-- 1. Project abbreviations ---------------------------------------------------

ALTER TABLE projects ADD COLUMN abbreviation TEXT NOT NULL DEFAULT '';

-- The abbreviation a name suggests: the initials of several words, else the
-- start of the only one. Accents are dropped; a name with no Latin letters to
-- offer gets PRJ, which its members can change.
CREATE FUNCTION public.project_abbreviation_base(project_name text) RETURNS text
LANGUAGE plpgsql IMMUTABLE SET search_path FROM CURRENT AS $$
DECLARE words text[]; letters text;
BEGIN
  words := ARRAY(
    SELECT part.word FROM regexp_split_to_table(
      upper(regexp_replace(normalize(project_name, NFKD), '[\u0300-\u036f]', '', 'g') COLLATE "C"),
      '[^A-Z0-9]+') WITH ORDINALITY AS part(word, place)
    WHERE part.word ~ '^[A-Z]' ORDER BY part.place);
  IF cardinality(words) > 1 THEN
    letters := (SELECT string_agg(left(part.word, 1), '' ORDER BY part.place)
      FROM unnest(words[1:4]) WITH ORDINALITY AS part(word, place));
  ELSE
    letters := left(words[1], 3);
  END IF;
  RETURN CASE WHEN char_length(letters) >= 2 THEN letters ELSE 'PRJ' END;
END;
$$;

-- `base`, or `base` with the first number that makes it free in the team.
CREATE FUNCTION public.free_project_abbreviation(scope uuid, self uuid, base text) RETURNS text
LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
DECLARE candidate text := base; suffix integer := 1;
BEGIN
  WHILE EXISTS (
    SELECT 1 FROM projects p
    WHERE COALESCE(p.team_id, p.organization_id) = scope AND p.abbreviation = candidate
      AND p.deleted_at IS NULL AND NOT p.channel_root AND p.id <> self
  ) LOOP
    suffix := suffix + 1;
    candidate := left(base, 10 - char_length(suffix::text)) || suffix::text;
  END LOOP;
  RETURN candidate;
END;
$$;

CREATE FUNCTION public.assign_project_abbreviation() RETURNS trigger
LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
DECLARE scope uuid := COALESCE(NEW.team_id, NEW.organization_id);
BEGIN
  NEW.abbreviation := upper(btrim(NEW.abbreviation) COLLATE "C");
  IF NEW.channel_root OR NEW.deleted_at IS NOT NULL THEN
    IF NEW.abbreviation = '' THEN
      NEW.abbreviation := public.project_abbreviation_base(NEW.name);
    END IF;
    RETURN NEW;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('project-abbreviation:' || scope::text, 0));
  IF NEW.abbreviation = '' THEN
    NEW.abbreviation := public.free_project_abbreviation(scope, NEW.id, public.project_abbreviation_base(NEW.name));
  ELSIF TG_OP = 'UPDATE' AND NEW.abbreviation = OLD.abbreviation THEN
    -- The project changed team or came back from deletion, and nobody chose an
    -- abbreviation: keep it unless the team already uses it. One a person did
    -- choose is left for the unique index to refuse.
    NEW.abbreviation := public.free_project_abbreviation(scope, NEW.id, NEW.abbreviation);
  END IF;
  RETURN NEW;
END;
$$;

-- The exclusive DDL locks last until commit, so no application transaction can
-- observe the disabled archive guards, even if the backfill aborts.
ALTER TABLE projects DISABLE TRIGGER USER;
DO $$
DECLARE project record;
BEGIN
  FOR project IN SELECT id, name, channel_root, deleted_at, COALESCE(team_id, organization_id) AS scope
    FROM projects ORDER BY created_at, id
  LOOP
    UPDATE projects SET abbreviation = CASE
      WHEN project.channel_root OR project.deleted_at IS NOT NULL THEN public.project_abbreviation_base(project.name)
      ELSE public.free_project_abbreviation(project.scope, project.id, public.project_abbreviation_base(project.name))
    END WHERE id = project.id;
  END LOOP;
END;
$$;
ALTER TABLE projects ENABLE TRIGGER USER;

ALTER TABLE projects ADD CONSTRAINT projects_abbreviation_format
  CHECK (abbreviation ~ '^[A-Z][A-Z0-9]{1,9}$');
CREATE UNIQUE INDEX projects_team_abbreviation_key
  ON projects ((COALESCE(team_id, organization_id)), abbreviation)
  WHERE deleted_at IS NULL AND NOT channel_root;
CREATE TRIGGER projects_abbreviation
  BEFORE INSERT OR UPDATE OF abbreviation, team_id, deleted_at, channel_root ON projects
  FOR EACH ROW EXECUTE FUNCTION public.assign_project_abbreviation();

-- 2. Ticket numbers ----------------------------------------------------------

ALTER TABLE tasks ADD COLUMN number INTEGER;

-- The last number each project handed out, so a deleted ticket's number is
-- never given to another. A table of its own: a counter on `projects` would
-- rewrite that row for every ticket.
CREATE TABLE project_ticket_counters (
  project_id UUID NOT NULL,
  last_number INTEGER NOT NULL,
  CONSTRAINT project_ticket_counters_pkey PRIMARY KEY (project_id),
  CONSTRAINT project_ticket_counters_project_id_fkey FOREIGN KEY (project_id)
    REFERENCES projects(id) ON DELETE CASCADE ON UPDATE CASCADE
);

ALTER TABLE tasks DISABLE TRIGGER USER;
UPDATE tasks t SET number = ranked.number FROM (
  SELECT id, row_number() OVER (PARTITION BY project_id ORDER BY created_at, id) AS number
  FROM tasks WHERE project_id IS NOT NULL
) ranked WHERE ranked.id = t.id;
ALTER TABLE tasks ENABLE TRIGGER USER;
INSERT INTO project_ticket_counters (project_id, last_number)
  SELECT project_id, max(number) FROM tasks WHERE project_id IS NOT NULL GROUP BY project_id;

CREATE UNIQUE INDEX tasks_project_id_number_key ON tasks (project_id, number);

CREATE FUNCTION public.assign_ticket_number() RETURNS trigger
LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
BEGIN
  IF NEW.project_id IS NULL THEN
    NEW.number := NULL;
  ELSIF TG_OP = 'UPDATE' AND NEW.project_id IS NOT DISTINCT FROM OLD.project_id THEN
    NEW.number := OLD.number;
  ELSE
    INSERT INTO project_ticket_counters (project_id, last_number) VALUES (NEW.project_id, 1)
    ON CONFLICT (project_id) DO UPDATE SET last_number = project_ticket_counters.last_number + 1
    RETURNING last_number INTO NEW.number;
  END IF;
  RETURN NEW;
END;
$$;
-- Named to fire after `tasks_protect_archived_board`: the project row is
-- locked first and the counter second, by every writer.
CREATE TRIGGER tasks_ticket_number BEFORE INSERT OR UPDATE OF project_id, number ON tasks
  FOR EACH ROW EXECUTE FUNCTION public.assign_ticket_number();

-- 3. Ticket dependencies -----------------------------------------------------

-- `task_id` waits for `depends_on_task_id`. Cycles longer than one ticket are
-- refused by the one writer (`task-dependencies.ts`), under a lock.
CREATE TABLE task_dependencies (
  task_id UUID NOT NULL,
  depends_on_task_id UUID NOT NULL,
  created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT task_dependencies_pkey PRIMARY KEY (task_id, depends_on_task_id),
  CONSTRAINT task_dependencies_not_self CHECK (task_id <> depends_on_task_id),
  CONSTRAINT task_dependencies_task_id_fkey FOREIGN KEY (task_id)
    REFERENCES tasks(id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT task_dependencies_depends_on_task_id_fkey FOREIGN KEY (depends_on_task_id)
    REFERENCES tasks(id) ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX task_dependencies_depends_on_task_id_idx ON task_dependencies (depends_on_task_id);

-- An archived project or board is read-only, so its tickets' dependencies are
-- too. A row that goes because either ticket was deleted finds that ticket
-- already gone and is let through: the archive never blocks another project's
-- deletion.
CREATE FUNCTION public.protect_archived_task_dependencies() RETURNS trigger
LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
DECLARE edge task_dependencies%ROWTYPE; project_archived timestamp; board_archived timestamp;
BEGIN
  IF TG_OP = 'DELETE' THEN edge := OLD; ELSE edge := NEW; END IF;
  SELECT p.archived_at, b.archived_at INTO project_archived, board_archived
  FROM tasks t
  JOIN tasks d ON d.id = edge.depends_on_task_id
  JOIN projects p ON p.id = t.project_id
  LEFT JOIN boards b ON b.id = t.board_id
  WHERE t.id = edge.task_id FOR SHARE OF p;
  IF project_archived IS NOT NULL THEN RAISE EXCEPTION 'PROJECT_ARCHIVED' USING ERRCODE = 'P0001'; END IF;
  IF board_archived IS NOT NULL THEN RAISE EXCEPTION 'BOARD_ARCHIVED'; END IF;
  RETURN edge;
END;
$$;
CREATE TRIGGER task_dependencies_archive_read_only BEFORE INSERT OR UPDATE OR DELETE ON task_dependencies
  FOR EACH ROW EXECUTE FUNCTION public.protect_archived_task_dependencies();

COMMIT;
