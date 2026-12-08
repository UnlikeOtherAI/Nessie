-- Keep the worker's original launch snapshot immutable. The recovered team
-- only applies to jobs that never recorded a selected local team.
ALTER TABLE task_sets ADD COLUMN legacy_team_id UUID,
  ADD CONSTRAINT task_sets_legacy_team_only CHECK
    (legacy_team_id IS NULL OR launch_origin #>> '{tenant,teamId}' IS NULL);

WITH missing AS (
  SELECT s.*, launch_origin #>> '{actionContext,uoaIdentity,teamId}' AS external_team,
    launch_origin #>> '{actionContext,uoaIdentity,organizationId}' AS external_org
  FROM task_sets s
  WHERE launch_origin #>> '{tenant,teamId}' IS NULL
    AND COALESCE(launch_origin #>> '{tenant,organizationId}', organization_id::text) = organization_id::text
), addresses AS (
  -- The execution thread belongs to the job. origin_thread_id, by contrast,
  -- is a user-selected conversation and cannot establish where it was launched.
  SELECT m.id, th.channel_id FROM missing m JOIN threads th ON th.id = m.execution_thread_id
  UNION
  SELECT m.id, c.id FROM missing m JOIN channels c ON c.id::text = m.launch_origin #>> '{tenant,channelId}'
), projects_at_launch AS (
  SELECT m.id, p.id AS project_id FROM missing m
  JOIN projects p ON p.organization_id = m.organization_id AND p.id::text = m.launch_origin #>> '{tenant,projectId}'
  UNION
  SELECT m.id, p.id FROM missing m JOIN addresses a ON a.id = m.id
  JOIN channels c ON c.id = a.channel_id AND c.organization_id = m.organization_id
  JOIN projects p ON p.id = c.project_id AND p.organization_id = m.organization_id
), evidence AS (
  SELECT m.id, t.id AS team_id FROM missing m
  JOIN organizations o ON o.id = m.organization_id AND o.external_org_id = m.external_org
  JOIN teams t ON t.external_team_id = m.external_team AND NOT t.system_managed
  JOIN projects anchor ON anchor.id = t.project_id AND anchor.organization_id = o.id
  UNION ALL
  SELECT m.id, t.id FROM missing m JOIN projects_at_launch a ON a.id = m.id
  JOIN projects p ON p.id = a.project_id
  JOIN teams t ON NOT t.system_managed AND
    (p.team_id = t.id OR (p.team_id IS NULL AND t.project_id = p.id))
  JOIN _prisma_migrations pm ON pm.migration_name = CASE WHEN p.channel_root
    THEN '20261003090000_channel_root_per_team' ELSE '20261002090000_project_team_backfill' END
    AND m.created_at > pm.finished_at AND pm.rolled_back_at IS NULL
  UNION ALL
  SELECT m.id, t.id FROM missing m JOIN addresses a ON a.id = m.id
  JOIN channels c ON c.id = a.channel_id AND c.organization_id = m.organization_id
    AND c.project_id IS NULL AND c.system_channel_type = 'client_channel'
  JOIN teams t ON t.id = c.team_id AND NOT t.system_managed
  UNION ALL
  -- Before those backfills only a contemporaneous non-root team anchor is
  -- evidence. Never assign an older job to a team chosen by a later backfill.
  SELECT m.id, t.id FROM missing m JOIN projects_at_launch a ON a.id = m.id
  JOIN projects p ON p.id = a.project_id AND NOT p.channel_root
  JOIN teams t ON t.project_id = p.id AND NOT t.system_managed AND t.created_at <= m.created_at
  WHERE NOT EXISTS (SELECT 1 FROM _prisma_migrations pm
    WHERE pm.migration_name = '20261002090000_project_team_backfill' AND pm.rolled_back_at IS NULL
      AND pm.finished_at < m.created_at)
), resolved AS (
  SELECT id, min(team_id::text)::uuid AS team_id FROM evidence
  GROUP BY id HAVING count(DISTINCT team_id) = 1
)
UPDATE task_sets s SET legacy_team_id = r.team_id FROM resolved r
JOIN missing m ON m.id = r.id
JOIN teams t ON t.id = r.team_id
JOIN organizations o ON o.id = m.organization_id
WHERE s.id = r.id AND (m.external_team IS NULL OR (t.external_team_id = m.external_team AND o.external_org_id = m.external_org));
