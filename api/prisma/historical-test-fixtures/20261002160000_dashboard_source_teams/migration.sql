-- Ownership comes from the content that actually uses a source, never its
-- creator's memberships. Preserve ambiguous/unattached rows and their secrets;
-- a null owner quarantines them until a scoped operator migration resolves it.
ALTER TABLE "dashboard_data_sources" ADD COLUMN "team_id" UUID;
ALTER TABLE "dashboard_data_sources" ADD CONSTRAINT "dashboard_data_sources_team_id_fkey"
  FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE CASCADE ON UPDATE CASCADE;

WITH project_teams AS (
  SELECT p.id, p.organization_id,
    COALESCE(p.team_id, CASE WHEN count(t.id) = 1 THEN min(t.id::text)::uuid END) AS team_id
  FROM projects p LEFT JOIN teams t ON t.project_id = p.id AND NOT t.system_managed
  WHERE NOT p.channel_root GROUP BY p.id
), dashboard_refs AS (
  SELECT w.source_id::text AS source_id, d.project_id FROM dashboard_widgets w
    JOIN dashboards d ON d.id = w.dashboard_id
  UNION ALL
  SELECT ds.source_id::text, d.project_id FROM dashboard_widget_snapshots s
    JOIN dashboard_datasets ds ON ds.id = s.dataset_id JOIN dashboards d ON d.id = s.dashboard_id
  UNION ALL
  SELECT entry->>'sourceId', d.project_id FROM dashboards d
    CROSS JOIN LATERAL jsonb_array_elements(
      CASE WHEN jsonb_typeof(d.presentation->'filters') = 'array' THEN d.presentation->'filters' ELSE '[]'::jsonb END
      || CASE WHEN jsonb_typeof(d.presentation->'attributions') = 'array'
        THEN d.presentation->'attributions' ELSE '[]'::jsonb END) entry
  UNION ALL
  SELECT COALESCE(entry->>'sourceId', entry->'spec'->>'sourceId'), d.project_id FROM dashboard_versions v
    JOIN dashboards d ON d.id = v.dashboard_id
    CROSS JOIN LATERAL jsonb_array_elements(
      CASE WHEN jsonb_typeof(v.widgets) = 'array' THEN v.widgets ELSE '[]'::jsonb END) entry
  UNION ALL
  SELECT entry->>'sourceId', d.project_id FROM dashboard_versions v JOIN dashboards d ON d.id = v.dashboard_id
    CROSS JOIN LATERAL jsonb_array_elements(
      CASE WHEN jsonb_typeof(v.presentation->'filters') = 'array' THEN v.presentation->'filters' ELSE '[]'::jsonb END
      || CASE WHEN jsonb_typeof(v.presentation->'attributions') = 'array'
        THEN v.presentation->'attributions' ELSE '[]'::jsonb END) entry
), material_scopes AS (
  SELECT m.source_id, scope->>'scopeType' AS kind, scope->>'scopeId' AS id
  FROM dashboard_source_materials m CROSS JOIN LATERAL jsonb_array_elements(
    CASE WHEN jsonb_typeof(m.access_basis) = 'array' THEN m.access_basis ELSE '[]'::jsonb END) scope
), ownership AS (
  SELECT s.id AS source_id, pt.team_id FROM dashboard_data_sources s
    JOIN dashboard_refs r ON r.source_id = s.id::text
    LEFT JOIN project_teams pt ON pt.id = r.project_id AND pt.organization_id = s.organization_id
  UNION ALL
  SELECT m.source_id, pt.team_id FROM material_scopes m JOIN dashboard_data_sources s ON s.id = m.source_id
    LEFT JOIN project_teams pt ON pt.id::text = m.id AND pt.organization_id = s.organization_id WHERE m.kind = 'project'
  UNION ALL
  SELECT m.source_id, pt.team_id FROM material_scopes m JOIN dashboard_data_sources s ON s.id = m.source_id
    LEFT JOIN channels c ON c.id::text = m.id AND c.organization_id = s.organization_id
    LEFT JOIN project_teams pt ON pt.id = c.project_id WHERE m.kind = 'channel'
  UNION ALL
  SELECT m.source_id, t.id FROM material_scopes m JOIN dashboard_data_sources s ON s.id = m.source_id
    LEFT JOIN teams t ON t.id::text = m.id
      AND EXISTS (SELECT 1 FROM projects p WHERE (p.id = t.project_id OR p.team_id = t.id)
        AND p.organization_id = s.organization_id) WHERE m.kind = 'team'
), unambiguous AS (
  SELECT source_id, min(team_id::text)::uuid AS team_id FROM ownership
  GROUP BY source_id HAVING count(DISTINCT team_id) = 1 AND bool_and(team_id IS NOT NULL)
)
UPDATE dashboard_data_sources s SET team_id = u.team_id FROM unambiguous u WHERE u.source_id = s.id;

UPDATE dashboard_data_sources SET refresh_mode = 'manual', interval_minutes = NULL,
  next_run_at = NULL, claimed_at = NULL, last_error_code = 'SOURCE_TEAM_UNRESOLVED' WHERE team_id IS NULL;
DROP INDEX "dashboard_data_sources_organization_id_name_key";
CREATE UNIQUE INDEX "dashboard_data_sources_team_id_name_key" ON "dashboard_data_sources"("team_id", "name");
