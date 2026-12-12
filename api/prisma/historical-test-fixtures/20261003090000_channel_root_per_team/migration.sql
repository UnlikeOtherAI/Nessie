-- One channel root per team (docs/standards/team-model.md → "The team is the
-- data boundary"): a team's shared rooms, direct messages and system homes
-- live in a `channel_root` project carrying that team, so none of them reach
-- another team. Greenfield, test data only: the organisation's existing root
-- goes to its home team, and other teams get their own root on first entry.

-- A root per team, not per organisation.
DROP INDEX IF EXISTS "projects_organization_channel_root_key";
CREATE UNIQUE INDEX "projects_team_channel_root_key"
  ON "projects"("team_id")
  WHERE "channel_root" = true;

-- The existing root is the organisation's home team's: its oldest non-system
-- team, the UOA-bound one first.
WITH home AS (
  SELECT DISTINCT ON (tp.organization_id) tp.organization_id, t.id AS team_id
  FROM "teams" t
  JOIN "projects" tp ON tp.id = t.project_id
  WHERE t.system_managed = false
  ORDER BY tp.organization_id, (t.external_team_id IS NULL), t.created_at, t.id
)
UPDATE "projects" p
SET team_id = home.team_id
FROM home
WHERE p.organization_id = home.organization_id
  AND p.channel_root = true
  AND p.team_id IS NULL;

-- Personal Assistant and global-agent homes name their team last
-- (`personalAssistantHomeKey`, `globalAgentHomeKey`), so the owner segment the
-- membership trigger reads keeps its position.
UPDATE "channels" c
SET dm_key = c.dm_key || ':' || p.team_id::text
FROM "projects" p
WHERE p.id = c.project_id
  AND p.team_id IS NOT NULL
  AND (
    (c.dm_key LIKE 'pa:%' AND array_length(string_to_array(c.dm_key, ':'), 1) = 3)
    OR (c.dm_key LIKE 'gagent:%' AND array_length(string_to_array(c.dm_key, ':'), 1) = 4)
  );

-- A built-in agent's to-do still lives in its principal's own home, in
-- whichever team that home is.
CREATE OR REPLACE FUNCTION assert_agent_todo_principal_scope() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  private_agent BOOLEAN;
  agent_slug TEXT;
  agent_kind_value TEXT;
  template_principal UUID;
  home_key TEXT;
  home_type TEXT;
  home_prefix TEXT;
BEGIN
  SELECT (agent_kind = 'personal_assistant' OR system_slug IS NOT NULL),
         system_slug, agent_kind::TEXT
    INTO private_agent, agent_slug, agent_kind_value FROM agents
    WHERE id = NEW.agent_id AND organization_id = NEW.organization_id;
  -- Leave a missing/cross-tenant parent to the authoritative composite FK.
  IF NOT FOUND THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' THEN
    IF NEW.principal_user_id IS DISTINCT FROM OLD.principal_user_id
      OR NEW.agent_id IS DISTINCT FROM OLD.agent_id
      OR NEW.organization_id IS DISTINCT FROM OLD.organization_id THEN
      RAISE EXCEPTION 'agent_todo_scope_immutable' USING ERRCODE = '23514';
    END IF;
  ELSE
    IF private_agent IS NULL OR private_agent <> (NEW.principal_user_id IS NOT NULL) THEN
      RAISE EXCEPTION 'agent_todo_principal_required' USING ERRCODE = '23514';
    END IF;
  END IF;
  IF TG_TABLE_NAME = 'agent_todos' THEN
    IF NEW.template_id IS NOT NULL THEN
      SELECT principal_user_id INTO template_principal FROM agent_todo_templates
        WHERE id = NEW.template_id AND agent_id = NEW.agent_id;
      IF template_principal IS DISTINCT FROM NEW.principal_user_id THEN
        RAISE EXCEPTION 'agent_todo_template_scope_mismatch' USING ERRCODE = '23514';
      END IF;
    END IF;
    IF NEW.principal_user_id IS NOT NULL AND NEW.thread_id IS NOT NULL THEN
      SELECT c.dm_key, c.system_channel_type::TEXT INTO home_key, home_type
        FROM threads t JOIN channels c ON c.id = t.channel_id
        WHERE t.id = NEW.thread_id AND c.organization_id = NEW.organization_id;
      IF agent_kind_value = 'personal_assistant' THEN
        home_prefix := 'pa:' || NEW.organization_id || ':' || NEW.principal_user_id || ':';
        IF home_type IS DISTINCT FROM 'personal_assistant' THEN
          RAISE EXCEPTION 'agent_todo_private_home_required' USING ERRCODE = '23514';
        END IF;
      ELSE
        home_prefix := 'gagent:' || agent_slug || ':' || NEW.organization_id || ':' || NEW.principal_user_id || ':';
        IF home_type IS DISTINCT FROM 'system_agent' THEN
          RAISE EXCEPTION 'agent_todo_private_home_required' USING ERRCODE = '23514';
        END IF;
      END IF;
      -- The principal's own home, then exactly one team id.
      IF home_key IS NULL
        OR left(home_key, length(home_prefix)) IS DISTINCT FROM home_prefix
        OR substring(home_key FROM length(home_prefix) + 1) !~ '^[0-9a-fA-F-]{36}$' THEN
        RAISE EXCEPTION 'agent_todo_private_home_required' USING ERRCODE = '23514';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END $$;
