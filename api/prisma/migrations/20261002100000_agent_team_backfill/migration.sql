-- Every ordinary agent records the team it belongs to: the team is the data
-- boundary, and an agent is listed, opened and run only inside its own team
-- (docs/standards/team-model.md → "The team is the data boundary").
--
-- An agent whose team_id is not a real (non-system) team of its organisation
-- takes, in order: its parent's team (a spawned worker belongs with the agent
-- that spawned it), its project's team (`projects.team_id`, else the team that
-- project anchors), else the organisation's home team — its oldest SSO-bound
-- team, else its oldest team. System agents (the Personal Assistant, global
-- agents) are organisation rows and are left alone.

-- Roots first, so a child can take its parent's corrected team below.
WITH real_teams AS (
  SELECT t.id, p.organization_id, t.project_id, t.external_team_id, t.created_at
  FROM teams t
  JOIN projects p ON p.id = t.project_id
  WHERE t.system_managed = false
), home_teams AS (
  SELECT DISTINCT ON (organization_id) organization_id, id
  FROM real_teams
  ORDER BY organization_id, (external_team_id IS NULL), created_at, id
)
UPDATE agents a
SET team_id = COALESCE(
  (SELECT rt.id FROM projects p JOIN real_teams rt ON rt.id = p.team_id
    WHERE p.id = a.project_id AND p.organization_id = a.organization_id),
  (SELECT rt.id FROM real_teams rt
    WHERE rt.project_id = a.project_id AND rt.organization_id = a.organization_id
    ORDER BY rt.created_at, rt.id LIMIT 1),
  (SELECT h.id FROM home_teams h WHERE h.organization_id = a.organization_id)
)
WHERE a.system_managed = false
  AND a.organization_id IS NOT NULL
  AND a.parent_agent_id IS NULL
  AND NOT EXISTS (
    SELECT 1 FROM real_teams rt
    WHERE rt.id = a.team_id AND rt.organization_id = a.organization_id
  );

WITH real_teams AS (
  SELECT t.id, p.organization_id, t.project_id, t.external_team_id, t.created_at
  FROM teams t
  JOIN projects p ON p.id = t.project_id
  WHERE t.system_managed = false
), home_teams AS (
  SELECT DISTINCT ON (organization_id) organization_id, id
  FROM real_teams
  ORDER BY organization_id, (external_team_id IS NULL), created_at, id
)
UPDATE agents a
SET team_id = COALESCE(
  (SELECT parent.team_id FROM agents parent JOIN real_teams rt ON rt.id = parent.team_id
    WHERE parent.id = a.parent_agent_id AND rt.organization_id = a.organization_id),
  (SELECT rt.id FROM projects p JOIN real_teams rt ON rt.id = p.team_id
    WHERE p.id = a.project_id AND p.organization_id = a.organization_id),
  (SELECT rt.id FROM real_teams rt
    WHERE rt.project_id = a.project_id AND rt.organization_id = a.organization_id
    ORDER BY rt.created_at, rt.id LIMIT 1),
  (SELECT h.id FROM home_teams h WHERE h.organization_id = a.organization_id)
)
WHERE a.system_managed = false
  AND a.organization_id IS NOT NULL
  AND a.parent_agent_id IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM real_teams rt
    WHERE rt.id = a.team_id AND rt.organization_id = a.organization_id
  );
