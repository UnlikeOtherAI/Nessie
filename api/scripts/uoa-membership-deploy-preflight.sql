-- Baseline-compatible, read-only refusal checks run before any replica drain.
-- Keep this limited to columns that exist before the new attribution migrations;
-- the final contraction migration repeats its authoritative checks transactionally.
BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;

WITH issues AS (
  SELECT 'uoa_subject_user_with_copied_profile_or_credential'::text AS issue,
         jsonb_build_object('userId', person.id) AS detail
  FROM users AS person
  WHERE person.uoa_sub IS NOT NULL
    AND (person.email IS NOT NULL OR person.display_name IS NOT NULL OR person.avatar_url IS NOT NULL
      OR person.avatar_attachment_id IS NOT NULL OR person.pronouns IS NOT NULL OR person.password_hash IS NOT NULL)

  UNION ALL

  SELECT 'bound_member_without_stable_subject'::text AS issue,
         jsonb_build_object('organizationId', member.organization_id, 'userId', member.user_id) AS detail
  FROM organization_members AS member
  JOIN organizations AS organization ON organization.id = member.organization_id
  JOIN users AS person ON person.id = member.user_id
  WHERE organization.external_org_id IS NOT NULL
    AND person.uoa_sub IS NULL

  UNION ALL

  SELECT 'team_organization_binding_mismatch',
         jsonb_build_object('teamId', team.id, 'teamOrgId', team.external_org_id,
           'organizationId', organization.id, 'organizationExternalId', organization.external_org_id)
  FROM teams AS team
  JOIN projects AS project ON project.id = team.project_id
  JOIN organizations AS organization ON organization.id = project.organization_id
  WHERE (team.external_team_id IS NOT NULL AND
      (organization.external_org_id IS NULL OR team.external_org_id IS DISTINCT FROM organization.external_org_id))
     OR (team.external_org_id IS NOT NULL AND team.external_team_id IS NULL)
     OR (organization.external_org_id IS NOT NULL AND team.external_team_id IS NULL)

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

COMMIT;
