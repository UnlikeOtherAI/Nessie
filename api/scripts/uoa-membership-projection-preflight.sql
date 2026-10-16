-- Read-only, repeatable preflight for 20261016150000_remove_uoa_membership_projections.
-- Run with psql after migrations 20261016100000 through 20261016145000 have
-- applied and before 20261016150000. It depends on organization_principals,
-- so it is not a pre-expansion baseline check. Drain old API and worker
-- replicas first; this script never modifies data.
BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;

WITH issues AS (
  SELECT 'uoa_subject_user_with_copied_profile_or_credential'::text AS issue,
         jsonb_build_object('userId', person.id) AS detail
  FROM users AS person
  WHERE person.uoa_sub IS NOT NULL
    AND (person.email IS NOT NULL OR person.display_name IS NOT NULL OR person.avatar_url IS NOT NULL
      OR person.avatar_attachment_id IS NOT NULL OR person.pronouns IS NOT NULL OR person.password_hash IS NOT NULL)

  UNION ALL

  SELECT 'bound_principal_with_copied_profile_or_credential'::text AS issue,
         jsonb_build_object('organizationId', principal.organization_id, 'userId', principal.user_id) AS detail
  FROM organization_principals AS principal
  JOIN organizations AS organization ON organization.id = principal.organization_id
  JOIN users AS person ON person.id = principal.user_id
  WHERE organization.external_org_id IS NOT NULL
    AND (person.email IS NOT NULL OR person.display_name IS NOT NULL OR person.avatar_url IS NOT NULL
      OR person.avatar_attachment_id IS NOT NULL OR person.pronouns IS NOT NULL OR person.password_hash IS NOT NULL)

  UNION ALL

  SELECT 'bound_member_without_matching_principal'::text AS issue,
         jsonb_build_object('organizationId', member.organization_id, 'userId', member.user_id) AS detail
  FROM organization_members AS member
  JOIN organizations AS organization ON organization.id = member.organization_id
  JOIN users AS person ON person.id = member.user_id
  LEFT JOIN organization_principals AS principal
    ON principal.organization_id = member.organization_id
   AND principal.user_id = member.user_id
  WHERE organization.external_org_id IS NOT NULL
    AND (person.uoa_sub IS NULL OR principal.id IS NULL
      OR principal.uoa_sub IS DISTINCT FROM person.uoa_sub)

  UNION ALL

  SELECT 'team_organization_binding_mismatch',
         jsonb_build_object('teamId', team.id, 'teamOrgId', team.external_org_id,
           'organizationId', organization.id, 'organizationExternalId', organization.external_org_id)
  FROM teams AS team
  JOIN projects AS project ON project.id = team.project_id
  JOIN organizations AS organization ON organization.id = project.organization_id
  WHERE (team.external_team_id IS NOT NULL AND
      (organization.external_org_id IS NULL OR team.external_org_id IS DISTINCT FROM organization.external_org_id
        OR team.system_managed IS TRUE))
     OR (team.external_org_id IS NOT NULL AND team.external_team_id IS NULL)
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

  UNION ALL

  SELECT 'bound_team_anchor_owned_by_another_team',
         jsonb_build_object('teamId', team.id, 'projectId', project.id, 'projectTeamId', project.team_id)
  FROM teams AS team
  JOIN projects AS project ON project.id = team.project_id
  JOIN organizations AS organization ON organization.id = project.organization_id
  WHERE team.external_team_id IS NOT NULL
    AND organization.external_org_id IS NOT NULL
    AND project.team_id IS NOT NULL
    AND project.team_id <> team.id

  UNION ALL

  SELECT 'bound_team_anchor_shared_by_teams',
         jsonb_build_object('projectId', team.project_id, 'teamIds', jsonb_agg(other_team.id))
  FROM teams AS team
  JOIN projects AS project ON project.id = team.project_id
  JOIN organizations AS organization ON organization.id = project.organization_id
  JOIN teams AS other_team ON other_team.project_id = team.project_id AND other_team.id <> team.id
  WHERE team.external_team_id IS NOT NULL
    AND organization.external_org_id IS NOT NULL
  GROUP BY team.project_id
)
SELECT issue, detail FROM issues ORDER BY issue, detail::text;

SELECT 'bound organization membership rows to remove' AS measure, count(*) AS rows
FROM organization_members AS member
JOIN organizations AS organization ON organization.id = member.organization_id
WHERE organization.external_org_id IS NOT NULL
UNION ALL
SELECT 'bound team membership rows to remove', count(*)
FROM team_members AS member
JOIN teams AS team ON team.id = member.team_id
JOIN projects AS project ON project.id = team.project_id
JOIN organizations AS organization ON organization.id = project.organization_id
WHERE organization.external_org_id IS NOT NULL
UNION ALL
SELECT 'UOA anchor project membership rows to remove', count(*)
FROM project_members AS member
JOIN projects AS project ON project.id = member.project_id
JOIN teams AS team ON team.project_id = project.id
JOIN organizations AS organization ON organization.id = project.organization_id
WHERE organization.external_org_id IS NOT NULL
  AND team.external_team_id IS NOT NULL
  AND team.external_org_id = organization.external_org_id
  AND (project.team_id IS NULL OR project.team_id = team.id)
UNION ALL
SELECT 'real project membership rows to preserve in bound organizations', count(*)
FROM project_members AS member
JOIN projects AS project ON project.id = member.project_id
JOIN organizations AS organization ON organization.id = project.organization_id
WHERE organization.external_org_id IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM teams AS team
    WHERE team.project_id = project.id AND team.external_team_id IS NOT NULL
      AND team.external_org_id = organization.external_org_id
      AND (project.team_id IS NULL OR project.team_id = team.id)
  )
UNION ALL
SELECT 'unbound organization membership rows to preserve', count(*)
FROM organization_members AS member
JOIN organizations AS organization ON organization.id = member.organization_id
WHERE organization.external_org_id IS NULL
UNION ALL
SELECT 'unbound team membership rows to preserve', count(*)
FROM team_members AS member
JOIN teams AS team ON team.id = member.team_id
JOIN projects AS project ON project.id = team.project_id
JOIN organizations AS organization ON organization.id = project.organization_id
WHERE organization.external_org_id IS NULL
UNION ALL
SELECT 'unbound project membership rows to preserve', count(*)
FROM project_members AS member
JOIN projects AS project ON project.id = member.project_id
JOIN organizations AS organization ON organization.id = project.organization_id
WHERE organization.external_org_id IS NULL;
COMMIT;
