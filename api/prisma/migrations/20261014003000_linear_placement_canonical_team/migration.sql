-- Match projectOwningTeamId: an explicit team wins, otherwise the first
-- ordinary anchored team by creation/id. Scalar legacy lookups could raise
-- cardinality errors when hidden or other legacy teams shared a project.
CREATE OR REPLACE FUNCTION validate_source_owned_task_placement() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  valid BOOLEAN;
BEGIN
  IF NEW.source_id IS NULL THEN RETURN NEW; END IF;
  SELECT EXISTS (
    SELECT 1 FROM task_external_links l
    JOIN tasks t ON t.id = l.task_id
    JOIN board_sources s ON s.id = l.source_id
    JOIN boards b ON b.id = NEW.board_id AND b.managed_source_id = s.id
    JOIN board_columns c ON c.id = NEW.column_id AND c.board_id = b.id
    JOIN projects tp ON tp.id = t.project_id
    JOIN projects bp ON bp.id = b.project_id
    JOIN projects sp ON sp.id = s.project_id
    CROSS JOIN LATERAL (
      SELECT COALESCE(
        (SELECT route FROM jsonb_array_elements(s.linear_board_config->'projectRoutes') route
          WHERE route->>'externalProjectId' = l.remote_project_id LIMIT 1),
        s.linear_board_config->'fallback') AS home
    ) destination
    WHERE l.task_id = NEW.task_id AND l.source_id = NEW.source_id AND l.remote_project_known
      AND t.organization_id = s.organization_id AND b.organization_id = s.organization_id
      AND COALESCE(tp.team_id, (SELECT id FROM teams WHERE project_id = tp.id AND system_managed = false
          ORDER BY created_at, id LIMIT 1)) IS NOT NULL
      AND COALESCE(tp.team_id, (SELECT id FROM teams WHERE project_id = tp.id AND system_managed = false
          ORDER BY created_at, id LIMIT 1))
        = COALESCE(bp.team_id, (SELECT id FROM teams WHERE project_id = bp.id AND system_managed = false
          ORDER BY created_at, id LIMIT 1))
      AND COALESCE(tp.team_id, (SELECT id FROM teams WHERE project_id = tp.id AND system_managed = false
          ORDER BY created_at, id LIMIT 1))
        = COALESCE(sp.team_id, (SELECT id FROM teams WHERE project_id = sp.id AND system_managed = false
          ORDER BY created_at, id LIMIT 1))
      AND destination.home->>'projectId' = t.project_id::text
      AND destination.home->>'boardId' = t.board_id::text
      AND (s.linear_board_config->'projectIds' = 'null'::jsonb
        OR s.linear_board_config->'projectIds' @> jsonb_build_array(l.remote_project_id))
      AND (b.id = t.board_id OR b.id::text = s.linear_board_config->>'aggregateBoardId')
      AND c.state_bindings @> jsonb_build_array(jsonb_build_object(
        'sourceId', s.id::text, 'externalStateId', l.remote_state_id))
  ) INTO valid;
  IF NOT valid THEN
    RAISE EXCEPTION 'Source placement does not match the canonical ticket and configured destination'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
