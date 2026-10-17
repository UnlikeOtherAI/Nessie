-- A legacy anchor project may have no project.team_id. Do not choose an
-- arbitrary team for a team-visible space if more than one team anchors it.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM knowledge_spaces AS space
    JOIN projects AS project ON project.id = space.project_id
    JOIN teams AS team ON team.project_id = project.id
    WHERE space.visibility = 'team'
      AND space.team_id IS NULL
      AND project.team_id IS NULL
    GROUP BY space.id
    HAVING COUNT(team.id) > 1
  ) THEN
    RAISE EXCEPTION 'Ambiguous team for a team-visible knowledge space';
  END IF;
END;
$$;
