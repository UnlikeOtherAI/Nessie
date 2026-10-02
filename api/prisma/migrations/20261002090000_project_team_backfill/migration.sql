-- Backfill `projects.team_id` so every project is in exactly one team
-- (docs/standards/team-model.md → "The team is the data boundary").
--
-- A team a session can select is "selectable": a non-system team that, in an
-- organisation bound to UnlikeOtherAI, is bound to a UOA team too (a bound
-- organisation's sessions only ever carry a UOA team), and in an unbound (local,
-- no-IdP) organisation is any non-system team (`POST /api/auth/switch-context`
-- may select any of them). The channel root stays NULL: a later change makes
-- the root per team.

-- (a) A project that anchors exactly one selectable team is in that team.
WITH selectable AS (
  SELECT t.id, t.project_id, t.created_at
  FROM "teams" t
  JOIN "projects" tp ON tp.id = t.project_id
  JOIN "organizations" o ON o.id = tp.organization_id
  WHERE t.system_managed = false
    AND (o.external_org_id IS NULL OR t.external_team_id IS NOT NULL)
), sole_anchor AS (
  SELECT project_id, (array_agg(id))[1] AS team_id
  FROM selectable
  GROUP BY project_id
  HAVING count(*) = 1
)
UPDATE "projects" p
SET team_id = sole_anchor.team_id
FROM sole_anchor
WHERE p.id = sole_anchor.project_id
  AND p.team_id IS NULL
  AND p.channel_root = false;

-- (b) A project that anchors no selectable team is in its organisation's home
-- team: the oldest non-system UOA-bound team, else the oldest non-system team.
-- A project anchoring two or more selectable teams is left NULL on purpose:
-- every one of those teams reaches it today through its anchor, and choosing
-- one would take it from the others' sessions. The anchor arm of
-- `projectInTeamWhere` keeps it reachable until it is resolved by hand.
WITH org_teams AS (
  SELECT tp.organization_id, t.id, t.created_at, t.external_team_id
  FROM "teams" t
  JOIN "projects" tp ON tp.id = t.project_id
  WHERE t.system_managed = false
), home AS (
  SELECT DISTINCT ON (organization_id) organization_id, id AS team_id
  FROM org_teams
  ORDER BY organization_id, (external_team_id IS NULL), created_at, id
), anchored AS (
  SELECT t.project_id
  FROM "teams" t
  JOIN "projects" tp ON tp.id = t.project_id
  JOIN "organizations" o ON o.id = tp.organization_id
  WHERE t.system_managed = false
    AND (o.external_org_id IS NULL OR t.external_team_id IS NOT NULL)
)
UPDATE "projects" p
SET team_id = home.team_id
FROM home
WHERE p.organization_id = home.organization_id
  AND p.team_id IS NULL
  AND p.channel_root = false
  AND NOT EXISTS (SELECT 1 FROM anchored WHERE anchored.project_id = p.id);
