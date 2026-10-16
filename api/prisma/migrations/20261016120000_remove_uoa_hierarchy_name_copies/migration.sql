BEGIN;

-- Organization and team names belong to UOA for bound tenants. Keep only
-- stable external ids here; a bound view must resolve labels from UOA rather
-- than display a fabricated local label when its directory is unavailable.
ALTER TABLE organizations ALTER COLUMN name DROP NOT NULL;
ALTER TABLE teams ALTER COLUMN name DROP NOT NULL;
ALTER TABLE projects ALTER COLUMN name DROP NOT NULL;

-- The historical UOA materializers create a new Project + Team pair and bind
-- the Project back to that Team. Refuse rows that no longer satisfy that
-- ownership shape instead of guessing which bound project name is a copy.
DO $$
DECLARE
  ambiguous record;
BEGIN
  SELECT team.id AS team_id, team.project_id, project.team_id AS project_team_id
    INTO ambiguous
    FROM teams AS team
    JOIN projects AS project ON project.id = team.project_id
   WHERE team.external_team_id IS NOT NULL
     AND project.team_id IS NOT NULL
     AND project.team_id <> team.id
   LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION
      'remove_uoa_hierarchy_name_copies: bound team % points at project % owned by team %; resolve ambiguous anchor ownership before retrying',
      ambiguous.team_id, ambiguous.project_id, ambiguous.project_team_id;
  END IF;

  SELECT team.project_id, count(*) AS team_count
    INTO ambiguous
    FROM teams AS team
   WHERE team.external_team_id IS NOT NULL
   GROUP BY team.project_id
  HAVING count(*) > 1
   LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION
      'remove_uoa_hierarchy_name_copies: project % is referenced by % bound teams; resolve ambiguous anchor ownership before retrying',
      ambiguous.project_id, ambiguous.team_count;
  END IF;
END;
$$;

UPDATE organizations
SET name = NULL
WHERE external_org_id IS NOT NULL
  AND name IS NOT NULL;

UPDATE teams
SET name = NULL
WHERE external_team_id IS NOT NULL
  AND name IS NOT NULL;

-- The historical UOA materializers create a new Project + Team pair. The
-- Team.project_id row is therefore the UOA label copy; separate projects in
-- the same team are product-owned and keep their names.
UPDATE projects AS project
SET name = NULL
FROM teams AS team
WHERE project.id = team.project_id
  AND team.external_team_id IS NOT NULL
  AND (project.team_id IS NULL OR project.team_id = team.id)
  AND project.name IS NOT NULL;

-- Enforce the ownership boundary at the database as well as in API writers.
-- Local installations can still name their orgs and teams; bound rows cannot
-- recreate UOA-owned labels through another writer or an older replica.
ALTER TABLE organizations
  ADD CONSTRAINT organizations_bound_name_is_null
  CHECK (external_org_id IS NULL OR name IS NULL);

ALTER TABLE teams
  ADD CONSTRAINT teams_bound_name_is_null
  CHECK (external_team_id IS NULL OR name IS NULL);

-- A team's anchor Project is an implementation record, not a Nessie-owned
-- project. Keep its label absent while bound. Other projects in the same team
-- remain genuine product records and keep ordinary name writes.
CREATE FUNCTION reject_bound_team_anchor_project_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS NOT NULL AND EXISTS (
    SELECT 1
    FROM teams
    WHERE project_id = NEW.id
      AND external_team_id IS NOT NULL
      AND (NEW.team_id IS NULL OR NEW.team_id = teams.id)
  ) THEN
    RAISE EXCEPTION 'bound team anchor projects cannot store a project name'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER projects_bound_team_anchor_name_guard
BEFORE INSERT OR UPDATE ON projects
FOR EACH ROW EXECUTE FUNCTION reject_bound_team_anchor_project_name();

CREATE FUNCTION reject_named_project_as_bound_team_anchor() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  anchor_name text;
BEGIN
  IF NEW.external_team_id IS NOT NULL THEN
    -- Serialize a bind with a concurrent name write to this same project.
    SELECT name INTO anchor_name
    FROM projects
    WHERE id = NEW.project_id
      AND (team_id IS NULL OR team_id = NEW.id)
    FOR UPDATE;
  END IF;
  IF NEW.external_team_id IS NOT NULL AND anchor_name IS NOT NULL THEN
    RAISE EXCEPTION 'a bound team anchor project cannot have a project name'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER teams_bound_anchor_name_guard
BEFORE INSERT OR UPDATE ON teams
FOR EACH ROW EXECUTE FUNCTION reject_named_project_as_bound_team_anchor();

COMMIT;
