BEGIN;

-- This contract is applied only after every API, worker and job reader/writer
-- has moved to live UOA authority. Keep local, unbound memberships and real
-- Nessie project grants. Stable OrganizationPrincipal attribution remains.
-- Populated local tenants cannot be rebound in place: create the UOA-bound
-- tenant first and migrate only after a separate explicit identity mapping.
DO $$
DECLARE
  issue record;
BEGIN
  SELECT NULL::uuid AS organization_id, person.id AS user_id INTO issue
  FROM users AS person
  WHERE person.uoa_sub IS NOT NULL
    AND (person.email IS NOT NULL OR person.display_name IS NOT NULL OR person.avatar_url IS NOT NULL
      OR person.avatar_attachment_id IS NOT NULL OR person.pronouns IS NOT NULL OR person.password_hash IS NOT NULL)
  LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION
      'remove_uoa_membership_projections: UOA-subject user % still has copied profile or credential fields; clear them before retrying',
      issue.user_id;
  END IF;

  SELECT principal.organization_id, principal.user_id INTO issue
  FROM organization_principals AS principal
  JOIN organizations AS organization ON organization.id = principal.organization_id
  JOIN users AS person ON person.id = principal.user_id
  WHERE organization.external_org_id IS NOT NULL
    AND (person.email IS NOT NULL OR person.display_name IS NOT NULL OR person.avatar_url IS NOT NULL
      OR person.avatar_attachment_id IS NOT NULL OR person.pronouns IS NOT NULL OR person.password_hash IS NOT NULL)
  LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION
      'remove_uoa_membership_projections: bound principal % in organization % still has copied profile or credential fields; clear them before retrying',
      issue.user_id, issue.organization_id;
  END IF;

  SELECT member.organization_id, member.user_id INTO issue
  FROM organization_members AS member
  JOIN organizations AS organization ON organization.id = member.organization_id
  JOIN users AS person ON person.id = member.user_id
  LEFT JOIN organization_principals AS principal
    ON principal.organization_id = member.organization_id
   AND principal.user_id = member.user_id
  WHERE organization.external_org_id IS NOT NULL
    AND (person.uoa_sub IS NULL OR principal.id IS NULL
      OR principal.uoa_sub IS DISTINCT FROM person.uoa_sub)
  LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION
      'remove_uoa_membership_projections: bound member % in organization % has no matching stable principal; resolve the identity mapping before retrying',
      issue.user_id, issue.organization_id;
  END IF;

  SELECT team.id AS team_id, team.project_id, organization.external_org_id AS organization_external_id,
         team.external_org_id AS team_external_id
    INTO issue
  FROM teams AS team
  JOIN projects AS project ON project.id = team.project_id
  JOIN organizations AS organization ON organization.id = project.organization_id
  WHERE (team.external_team_id IS NOT NULL
      AND (organization.external_org_id IS NULL
        OR team.external_org_id IS DISTINCT FROM organization.external_org_id
        OR team.system_managed IS TRUE))
    OR (organization.external_org_id IS NOT NULL AND team.external_team_id IS NULL
      AND NOT (
        team.system_managed IS TRUE
        AND team.external_org_id IS NULL
        AND project.channel_root IS TRUE
        AND project.team_id IS NOT NULL
        AND EXISTS (
          SELECT 1
          FROM teams AS owner_team
          JOIN projects AS owner_anchor ON owner_anchor.id = owner_team.project_id
          WHERE owner_team.id = project.team_id
            AND owner_team.system_managed IS FALSE
            AND owner_team.external_team_id IS NOT NULL
            AND owner_team.external_org_id = organization.external_org_id
            AND owner_anchor.organization_id = organization.id
        )
      ))
    OR (team.external_org_id IS NOT NULL AND team.external_team_id IS NULL)
  LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION
      'remove_uoa_membership_projections: team % has incomplete or mismatched organization binding (team %, organization %); resolve it before retrying',
      issue.team_id, issue.team_external_id, issue.organization_external_id;
  END IF;

  SELECT team.id AS team_id, team.project_id, project.team_id AS project_team_id
    INTO issue
  FROM teams AS team
  JOIN projects AS project ON project.id = team.project_id
  JOIN organizations AS organization ON organization.id = project.organization_id
  WHERE team.external_team_id IS NOT NULL
    AND organization.external_org_id IS NOT NULL
    AND (project.organization_id <> organization.id
      OR (project.team_id IS NOT NULL AND project.team_id <> team.id))
  LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION
      'remove_uoa_membership_projections: bound team % anchor project % is owned by team %; resolve anchor ownership before retrying',
      issue.team_id, issue.project_id, issue.project_team_id;
  END IF;

  SELECT team.project_id, count(*) AS team_count
    INTO issue
  FROM teams AS team
  JOIN projects AS project ON project.id = team.project_id
  JOIN organizations AS organization ON organization.id = project.organization_id
  WHERE team.external_team_id IS NOT NULL
    AND organization.external_org_id IS NOT NULL
  GROUP BY team.project_id
  HAVING count(*) > 1
  LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION
      'remove_uoa_membership_projections: project % is referenced by % bound teams; resolve anchor ownership before retrying',
      issue.project_id, issue.team_count;
  END IF;

  SELECT team.id AS bound_team_id, team.project_id, other_team.id AS other_team_id
    INTO issue
  FROM teams AS team
  JOIN projects AS project ON project.id = team.project_id
  JOIN organizations AS organization ON organization.id = project.organization_id
  JOIN teams AS other_team ON other_team.project_id = team.project_id AND other_team.id <> team.id
  WHERE team.external_team_id IS NOT NULL
    AND organization.external_org_id IS NOT NULL
  LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION
      'remove_uoa_membership_projections: anchor project % is also referenced by team %; resolve shared ownership before retrying',
      issue.project_id, issue.other_team_id;
  END IF;
END $$;

-- Membership and role are never attribution. Do not delete or rewrite the
-- OrganizationPrincipal rows established by the preceding migrations.
DELETE FROM organization_members AS member
USING organizations AS organization
WHERE organization.id = member.organization_id
  AND organization.external_org_id IS NOT NULL;

DELETE FROM team_members AS member
USING teams AS team, projects AS project, organizations AS organization
WHERE team.id = member.team_id
  AND project.id = team.project_id
  AND organization.id = project.organization_id
  AND organization.external_org_id IS NOT NULL;

-- Only the structurally proven canonical Team.projectId anchors are
-- UOA-derived. Product projects in the same bound team remain untouched.
DELETE FROM project_members AS member
USING teams AS team, projects AS project, organizations AS organization
WHERE project.id = member.project_id
  AND team.project_id = project.id
  AND project.id = member.project_id
  AND organization.id = project.organization_id
  AND organization.external_org_id IS NOT NULL
  AND team.external_team_id IS NOT NULL
  AND team.external_org_id = organization.external_org_id
  AND (project.team_id IS NULL OR project.team_id = team.id);

DROP TRIGGER IF EXISTS organization_members_create_attribution_anchor ON organization_members;
DROP FUNCTION IF EXISTS anchor_organization_member_insert();

CREATE FUNCTION reject_binding_organization_with_local_memberships() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.external_org_id IS NULL AND NEW.external_org_id IS NOT NULL THEN
    PERFORM person.id
    FROM organization_principals AS principal
    JOIN users AS person ON person.id = principal.user_id
    WHERE principal.organization_id = NEW.id
    ORDER BY person.id
    FOR UPDATE OF person;
    IF EXISTS (
      SELECT 1
      FROM organization_principals AS principal
      JOIN users AS person ON person.id = principal.user_id
      WHERE principal.organization_id = NEW.id
        AND (principal.uoa_sub IS NULL OR principal.uoa_sub IS DISTINCT FROM person.uoa_sub
          OR person.email IS NOT NULL OR person.display_name IS NOT NULL OR person.avatar_url IS NOT NULL
          OR person.avatar_attachment_id IS NOT NULL OR person.pronouns IS NOT NULL OR person.password_hash IS NOT NULL)
    ) THEN
      RAISE EXCEPTION 'UOA binding requires mapped principals without copied profile or credential fields'
        USING ERRCODE = 'check_violation';
    END IF;
    IF EXISTS (SELECT 1 FROM organization_members WHERE organization_id = NEW.id)
      OR EXISTS (
        SELECT 1
        FROM team_members AS member
        JOIN teams AS team ON team.id = member.team_id
        JOIN projects AS project ON project.id = team.project_id
        WHERE project.organization_id = NEW.id
      ) THEN
      RAISE EXCEPTION 'UOA binding requires an organization without local membership projections'
        USING ERRCODE = 'check_violation';
    END IF;
    IF EXISTS (
      SELECT 1
      FROM teams AS team
      JOIN projects AS project ON project.id = team.project_id
      WHERE project.organization_id = NEW.id
    ) THEN
      RAISE EXCEPTION 'UOA binding requires an empty organization with no existing teams; create the bound tenant first'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER organizations_bound_membership_projection_guard
BEFORE UPDATE OF external_org_id ON organizations
FOR EACH ROW EXECUTE FUNCTION reject_binding_organization_with_local_memberships();

CREATE FUNCTION reject_bound_organization_membership_projection() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  organization_external_id text;
BEGIN
  SELECT external_org_id INTO organization_external_id
  FROM organizations WHERE id = NEW.organization_id FOR SHARE;
  IF organization_external_id IS NOT NULL THEN
    RAISE EXCEPTION 'bound organization membership is owned by UOA'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER organization_members_bound_projection_guard
BEFORE INSERT OR UPDATE OF organization_id, user_id, role, deactivated_at
ON organization_members
FOR EACH ROW EXECUTE FUNCTION reject_bound_organization_membership_projection();

CREATE FUNCTION reject_bound_team_membership_projection() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  organization_external_id text;
BEGIN
  SELECT organization.external_org_id INTO organization_external_id
  FROM teams AS team
  JOIN projects AS project ON project.id = team.project_id
  JOIN organizations AS organization ON organization.id = project.organization_id
  WHERE team.id = NEW.team_id
  FOR SHARE OF team, project, organization;
  IF organization_external_id IS NOT NULL OR EXISTS (
    SELECT 1
    FROM teams AS team
    JOIN projects AS project ON project.id = team.project_id
    JOIN organizations AS organization ON organization.id = project.organization_id
    WHERE team.id = NEW.team_id
      AND (organization.external_org_id IS NOT NULL
        OR team.external_org_id IS NOT NULL
        OR team.external_team_id IS NOT NULL)
  ) THEN
    RAISE EXCEPTION 'bound team membership is owned by UOA'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER team_members_bound_projection_guard
BEFORE INSERT OR UPDATE OF team_id, user_id, role ON team_members
FOR EACH ROW EXECUTE FUNCTION reject_bound_team_membership_projection();

CREATE FUNCTION reject_bound_team_anchor_project_membership() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  anchor_team_id uuid;
BEGIN
  -- Serialize project-member writes against a team binding or anchor change,
  -- including a team row that is being inserted concurrently.
  PERFORM 1 FROM projects WHERE id = NEW.project_id FOR SHARE;
  PERFORM 1 FROM teams WHERE project_id = NEW.project_id FOR SHARE;
  SELECT team.id INTO anchor_team_id
  FROM teams AS team
  JOIN projects AS project ON project.id = team.project_id
  JOIN organizations AS organization ON organization.id = project.organization_id
  WHERE project.id = NEW.project_id
    AND team.external_team_id IS NOT NULL
    AND team.external_org_id = organization.external_org_id
    AND organization.external_org_id IS NOT NULL
    AND (project.team_id IS NULL OR project.team_id = team.id)
  LIMIT 1;
  IF anchor_team_id IS NOT NULL THEN
    RAISE EXCEPTION 'UOA team anchor project membership is owned by UOA'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER project_members_bound_anchor_projection_guard
BEFORE INSERT OR UPDATE OF project_id, user_id, role ON project_members
FOR EACH ROW EXECUTE FUNCTION reject_bound_team_anchor_project_membership();

CREATE FUNCTION reject_uoa_profile_copy() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM organization.id
  FROM organization_principals AS principal
  JOIN organizations AS organization ON organization.id = principal.organization_id
  WHERE principal.user_id = NEW.id
  ORDER BY organization.id
  FOR SHARE OF organization;
  IF (NEW.uoa_sub IS NOT NULL AND
      (NEW.email IS NOT NULL OR NEW.display_name IS NOT NULL OR NEW.avatar_url IS NOT NULL
        OR NEW.avatar_attachment_id IS NOT NULL OR NEW.pronouns IS NOT NULL OR NEW.password_hash IS NOT NULL))
    OR ((NEW.email IS NOT NULL OR NEW.display_name IS NOT NULL OR NEW.avatar_url IS NOT NULL
      OR NEW.avatar_attachment_id IS NOT NULL OR NEW.pronouns IS NOT NULL OR NEW.password_hash IS NOT NULL)
      AND EXISTS (
      SELECT 1
      FROM organization_principals AS principal
      JOIN organizations AS organization ON organization.id = principal.organization_id
      WHERE principal.user_id = NEW.id AND organization.external_org_id IS NOT NULL
    )) THEN
    RAISE EXCEPTION 'UOA identity and profile data cannot be copied into User'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER users_bound_profile_copy_guard
BEFORE INSERT OR UPDATE OF uoa_sub, email, display_name, avatar_url, avatar_attachment_id, pronouns, password_hash
ON users FOR EACH ROW EXECUTE FUNCTION reject_uoa_profile_copy();

CREATE FUNCTION reject_uoa_profile_on_principal_binding() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM 1 FROM organizations WHERE id = NEW.organization_id FOR SHARE;
  PERFORM 1 FROM users WHERE id = NEW.user_id FOR UPDATE;
  IF EXISTS (
    SELECT 1
    FROM organizations AS organization
    JOIN users AS person ON person.id = NEW.user_id
    WHERE organization.id = NEW.organization_id
      AND organization.external_org_id IS NOT NULL
      AND (person.email IS NOT NULL OR person.display_name IS NOT NULL OR person.avatar_url IS NOT NULL
        OR person.avatar_attachment_id IS NOT NULL OR person.pronouns IS NOT NULL OR person.password_hash IS NOT NULL)
  ) THEN
    RAISE EXCEPTION 'UOA identity and profile data cannot be copied into User'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER organization_principals_bound_profile_copy_guard
BEFORE INSERT OR UPDATE OF organization_id, user_id ON organization_principals
FOR EACH ROW EXECUTE FUNCTION reject_uoa_profile_on_principal_binding();

CREATE FUNCTION reject_bound_team_anchor_reassignment() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.team_id IS DISTINCT FROM NEW.team_id
    AND EXISTS (
      SELECT 1
      FROM teams AS system_team
      JOIN projects AS old_root ON old_root.id = system_team.project_id
      JOIN organizations AS old_organization ON old_organization.id = old_root.organization_id
      WHERE system_team.project_id = NEW.id
        AND system_team.system_managed IS TRUE
        AND old_organization.external_org_id IS NOT NULL
    ) THEN
    RAISE EXCEPTION 'a bound channel root cannot change its owning team'
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.organization_id IS DISTINCT FROM OLD.organization_id
    AND EXISTS (
      SELECT 1
      FROM teams AS system_team
      JOIN projects AS old_root ON old_root.id = system_team.project_id
      JOIN organizations AS old_organization ON old_organization.id = old_root.organization_id
      WHERE system_team.project_id = NEW.id
        AND system_team.system_managed IS TRUE
        AND old_organization.external_org_id IS NOT NULL
    ) THEN
    RAISE EXCEPTION 'a bound system team cannot be moved to another organization'
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.team_id IS NOT NULL AND NEW.team_id IS NULL
    AND EXISTS (
      SELECT 1
      FROM teams AS owner_team
      JOIN organizations AS organization ON organization.external_org_id = owner_team.external_org_id
      WHERE owner_team.id = OLD.team_id
        AND owner_team.project_id = OLD.id
        AND owner_team.external_team_id IS NOT NULL
        AND owner_team.system_managed IS FALSE
        AND organization.id = OLD.organization_id
    ) THEN
    RAISE EXCEPTION 'a bound UOA team anchor cannot be detached from its owning team'
      USING ERRCODE = 'check_violation';
  END IF;
  IF EXISTS (
    SELECT 1
    FROM teams AS system_team
    JOIN organizations AS organization ON organization.id = NEW.organization_id
    WHERE system_team.project_id = NEW.id
      AND system_team.system_managed IS TRUE
      AND system_team.external_team_id IS NULL
      AND organization.external_org_id IS NOT NULL
      AND (NEW.channel_root IS NOT TRUE OR NEW.team_id IS NULL OR NOT EXISTS (
        SELECT 1
        FROM teams AS owner_team
        JOIN projects AS owner_anchor ON owner_anchor.id = owner_team.project_id
        WHERE owner_team.id = NEW.team_id
          AND owner_team.system_managed IS FALSE
          AND owner_team.external_team_id IS NOT NULL
          AND owner_team.external_org_id = organization.external_org_id
          AND owner_anchor.organization_id = organization.id
      ))
  ) THEN
    RAISE EXCEPTION 'a bound system team must remain under its owning channel root'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.team_id IS NOT NULL AND EXISTS (
    SELECT 1
    FROM teams AS team
    JOIN projects AS anchor ON anchor.id = team.project_id
    JOIN organizations AS organization ON organization.id = anchor.organization_id
    WHERE team.project_id = NEW.id
      AND team.external_team_id IS NOT NULL
      AND team.external_org_id = organization.external_org_id
      AND team.id <> NEW.team_id
  ) THEN
    RAISE EXCEPTION 'a UOA team anchor project cannot be assigned to another team'
      USING ERRCODE = 'check_violation';
  END IF;
  IF EXISTS (
    SELECT 1
    FROM teams AS team
    JOIN organizations AS organization ON organization.id = NEW.organization_id
    WHERE team.project_id = NEW.id
      AND team.external_team_id IS NOT NULL
      AND (team.system_managed IS TRUE
        OR organization.external_org_id IS NULL
        OR team.external_org_id IS DISTINCT FROM organization.external_org_id)
  ) THEN
    RAISE EXCEPTION 'a bound team anchor cannot be moved or detached from its organization'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER projects_bound_team_anchor_owner_guard
BEFORE INSERT OR UPDATE OF team_id, channel_root, organization_id ON projects
FOR EACH ROW EXECUTE FUNCTION reject_bound_team_anchor_reassignment();

CREATE FUNCTION reject_binding_team_with_project_memberships() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  organization_external_id text;
  bound_organization_uuid uuid;
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.external_team_id IS NOT NULL AND (
    OLD.external_team_id IS DISTINCT FROM NEW.external_team_id
    OR OLD.external_org_id IS DISTINCT FROM NEW.external_org_id
    OR OLD.project_id IS DISTINCT FROM NEW.project_id
    OR OLD.system_managed IS DISTINCT FROM NEW.system_managed
  ) THEN
    RAISE EXCEPTION 'UOA team identity and anchor are immutable'
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.system_managed IS TRUE
    AND OLD.external_team_id IS NULL
    AND OLD.project_id IS DISTINCT FROM NEW.project_id
    AND EXISTS (
      SELECT 1
      FROM projects AS old_project
      JOIN organizations AS old_organization ON old_organization.id = old_project.organization_id
      WHERE old_project.id = OLD.project_id
        AND old_organization.external_org_id IS NOT NULL
    ) THEN
    RAISE EXCEPTION 'a bound system team cannot leave its channel root'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.external_team_id IS NULL THEN
    SELECT organization.external_org_id, organization.id
      INTO organization_external_id, bound_organization_uuid
    FROM projects AS project
    JOIN organizations AS organization ON organization.id = project.organization_id
    WHERE project.id = NEW.project_id
    FOR UPDATE OF project
    FOR SHARE OF organization;
    IF NEW.external_org_id IS NOT NULL OR (
      organization_external_id IS NOT NULL AND NOT EXISTS (
        SELECT 1
        FROM projects AS root
        JOIN teams AS owner_team ON owner_team.id = root.team_id
        JOIN projects AS owner_anchor ON owner_anchor.id = owner_team.project_id
        WHERE root.id = NEW.project_id
          AND root.channel_root IS TRUE
          AND root.team_id IS NOT NULL
          AND NEW.system_managed IS TRUE
          AND owner_team.system_managed IS FALSE
          AND owner_team.external_team_id IS NOT NULL
          AND owner_team.external_org_id = organization_external_id
          AND owner_anchor.organization_id = bound_organization_uuid
          AND root.organization_id = bound_organization_uuid
      )
    ) THEN
      RAISE EXCEPTION 'every team in a UOA-bound organization requires its stable UOA team reference'
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE'
    AND OLD.external_team_id IS NOT DISTINCT FROM NEW.external_team_id
    AND OLD.external_org_id IS NOT DISTINCT FROM NEW.external_org_id
    AND OLD.project_id IS NOT DISTINCT FROM NEW.project_id
    AND OLD.system_managed IS NOT DISTINCT FROM NEW.system_managed THEN
    RETURN NEW;
  END IF;

  SELECT organization.external_org_id INTO organization_external_id
  FROM projects AS project
  JOIN organizations AS organization ON organization.id = project.organization_id
  WHERE project.id = NEW.project_id
    AND (project.team_id IS NULL OR project.team_id = NEW.id)
  FOR UPDATE OF project
  FOR SHARE OF organization;

  IF organization_external_id IS NULL
    OR NEW.external_org_id IS DISTINCT FROM organization_external_id THEN
    RAISE EXCEPTION 'UOA team binding must match its organization'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.system_managed IS TRUE THEN
    RAISE EXCEPTION 'UOA-bound user teams cannot be system-managed teams'
      USING ERRCODE = 'check_violation';
  END IF;

  IF EXISTS (SELECT 1 FROM team_members WHERE team_id = NEW.id)
    OR EXISTS (SELECT 1 FROM project_members WHERE project_id = NEW.project_id) THEN
    RAISE EXCEPTION 'UOA team binding requires an unprojected membership anchor'
      USING ERRCODE = 'check_violation';
  END IF;
  IF EXISTS (SELECT 1 FROM teams WHERE project_id = NEW.project_id
      AND id <> NEW.id AND external_team_id IS NOT NULL) THEN
    RAISE EXCEPTION 'a UOA team anchor project cannot be shared by multiple bound teams'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER teams_bound_membership_projection_guard
BEFORE INSERT OR UPDATE OF external_team_id, external_org_id, project_id, system_managed ON teams
FOR EACH ROW EXECUTE FUNCTION reject_binding_team_with_project_memberships();

COMMIT;
