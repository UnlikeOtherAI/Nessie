-- The organisation's single root went to its home team
-- (20261003090000_channel_root_per_team), and with it two kinds of room that
-- belong to another team (docs/standards/team-model.md → "The team is the data
-- boundary"):
--   * an agent mailbox's operations room (`agent_email`, public) sitting in
--     the root because its agent is bound to no project: it belongs in the
--     root of its agent's team (`resolveMailboxScope`);
--   * an external-agent product's DM (`extagent:<slug>:<org>:<user>:<team>`):
--     it belongs in the root of the team whose UOA id its key names, under
--     that root's External Agent System team (`ensureExternalAgentBootstrap`).
-- Each moves to its own team's root, created here when that team has none yet.
-- One block that touches only misplaced rows, so running it again is a no-op.
DO $$
DECLARE
  target RECORD;
  root_id UUID;
  standalone_id UUID;
  external_id UUID;
BEGIN
  FOR target IN
    SELECT DISTINCT c.organization_id, owner.id AS team_id
    FROM channels c
    JOIN projects current_root ON current_root.id = c.project_id AND current_root.channel_root
    JOIN agent_mailboxes m ON m.channel_id = c.id
    JOIN agents a ON a.id = m.agent_id AND a.organization_id = c.organization_id
    JOIN teams owner ON owner.id = a.team_id AND owner.system_managed = false
    WHERE current_root.team_id IS DISTINCT FROM owner.id
    UNION
    SELECT DISTINCT c.organization_id, owner.id AS team_id
    FROM channels c
    JOIN projects current_root ON current_root.id = c.project_id AND current_root.channel_root
    JOIN teams owner ON owner.external_team_id = split_part(c.dm_key, ':', 5)
      AND owner.system_managed = false
    WHERE c.system_channel_type = 'external_agent'
      AND c.dm_key LIKE 'extagent:%'
      AND array_length(string_to_array(c.dm_key, ':'), 1) = 5
      AND current_root.team_id IS DISTINCT FROM owner.id
      AND EXISTS (
        SELECT 1 FROM projects owned
        WHERE (owned.id = owner.project_id OR owned.team_id = owner.id)
          AND owned.organization_id = c.organization_id
      )
  LOOP
    SELECT id INTO root_id FROM projects
      WHERE channel_root AND team_id = target.team_id AND organization_id = target.organization_id
      ORDER BY created_at, id LIMIT 1;
    IF root_id IS NULL THEN
      INSERT INTO projects (id, name, organization_id, team_id, channel_root, updated_at)
        VALUES (gen_random_uuid(), 'Standalone channels', target.organization_id, target.team_id, true, now())
        RETURNING id INTO root_id;
    END IF;

    SELECT id INTO standalone_id FROM teams
      WHERE project_id = root_id AND system_managed AND name = 'Standalone channels'
      ORDER BY created_at, id LIMIT 1;
    IF standalone_id IS NULL THEN
      INSERT INTO teams (id, name, project_id, system_managed, updated_at)
        VALUES (gen_random_uuid(), 'Standalone channels', root_id, true, now())
        RETURNING id INTO standalone_id;
    END IF;

    UPDATE channels c
      SET project_id = root_id, team_id = standalone_id, updated_at = now()
      FROM agent_mailboxes m, agents a, projects current_root
      WHERE m.channel_id = c.id
        AND a.id = m.agent_id
        AND a.team_id = target.team_id
        AND current_root.id = c.project_id
        AND current_root.channel_root
        AND current_root.id <> root_id;

    IF EXISTS (
      SELECT 1 FROM channels c
      JOIN projects current_root ON current_root.id = c.project_id AND current_root.channel_root
      JOIN teams owner ON owner.id = target.team_id
      WHERE c.organization_id = target.organization_id
        AND c.system_channel_type = 'external_agent'
        AND c.dm_key LIKE 'extagent:%'
        AND array_length(string_to_array(c.dm_key, ':'), 1) = 5
        AND split_part(c.dm_key, ':', 5) = owner.external_team_id
        AND current_root.id <> root_id
    ) THEN
      SELECT id INTO external_id FROM teams
        WHERE project_id = root_id AND system_managed AND name = 'External Agent System'
        ORDER BY created_at, id LIMIT 1;
      IF external_id IS NULL THEN
        INSERT INTO teams (id, name, project_id, system_managed, updated_at)
          VALUES (gen_random_uuid(), 'External Agent System', root_id, true, now())
          RETURNING id INTO external_id;
      END IF;

      UPDATE channels c
        SET project_id = root_id, team_id = external_id, updated_at = now()
        FROM projects current_root, teams owner
        WHERE current_root.id = c.project_id
          AND current_root.channel_root
          AND current_root.id <> root_id
          AND owner.id = target.team_id
          AND c.organization_id = target.organization_id
          AND c.system_channel_type = 'external_agent'
          AND c.dm_key LIKE 'extagent:%'
          AND array_length(string_to_array(c.dm_key, ':'), 1) = 5
          AND split_part(c.dm_key, ':', 5) = owner.external_team_id;
    END IF;
  END LOOP;
END $$;
