-- Keep checklist team scope immutable and require a source template in the
-- same agent, organisation, and team before copying it.
CREATE OR REPLACE FUNCTION assert_agent_todo_principal_scope() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  built_in_agent BOOLEAN;
  agent_slug TEXT;
  agent_kind_value TEXT;
  agent_visibility_value TEXT;
  agent_owner UUID;
  template_principal UUID;
  home_key TEXT;
  home_type TEXT;
  home_channel_type TEXT;
  home_visibility TEXT;
  home_deleted_at TIMESTAMPTZ;
  home_archived_at TIMESTAMPTZ;
  home_project_id UUID;
  home_prefix TEXT;
  home_channel_id UUID;
BEGIN
  SELECT (agent_kind = 'personal_assistant' OR system_slug IS NOT NULL),
         system_slug, agent_kind::TEXT, visibility::TEXT, owner_user_id
    INTO built_in_agent, agent_slug, agent_kind_value, agent_visibility_value, agent_owner
    FROM agents WHERE id = NEW.agent_id AND organization_id = NEW.organization_id;
  -- The composite foreign key owns a missing or cross-tenant agent refusal.
  IF NOT FOUND THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' THEN
    IF NEW.principal_user_id IS DISTINCT FROM OLD.principal_user_id
      OR NEW.agent_id IS DISTINCT FROM OLD.agent_id
      OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
      OR NEW.team_id IS DISTINCT FROM OLD.team_id THEN
      RAISE EXCEPTION 'agent_todo_scope_immutable' USING ERRCODE = '23514';
    END IF;
  ELSIF built_in_agent AND NEW.principal_user_id IS NULL THEN
    RAISE EXCEPTION 'agent_todo_principal_required' USING ERRCODE = '23514';
  END IF;

  IF TG_TABLE_NAME = 'agent_todos' THEN
    IF NEW.template_id IS NOT NULL THEN
      SELECT principal_user_id INTO template_principal FROM agent_todo_templates
        WHERE id = NEW.template_id AND agent_id = NEW.agent_id
          AND organization_id = NEW.organization_id AND team_id = NEW.team_id;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'agent_todo_template_scope_mismatch' USING ERRCODE = '23514';
      END IF;
      IF template_principal IS DISTINCT FROM NEW.principal_user_id
        AND NOT (NOT built_in_agent AND template_principal IS NULL
          AND NEW.principal_user_id IS NOT NULL) THEN
        RAISE EXCEPTION 'agent_todo_template_scope_mismatch' USING ERRCODE = '23514';
      END IF;
    END IF;
    IF NEW.principal_user_id IS NOT NULL AND NEW.thread_id IS NOT NULL THEN
      SELECT c.id, c.dm_key, c.system_channel_type::TEXT, c.type::TEXT,
             c.visibility::TEXT, c.deleted_at, c.archived_at, c.project_id
        INTO home_channel_id, home_key, home_type, home_channel_type,
             home_visibility, home_deleted_at, home_archived_at, home_project_id
        FROM threads t JOIN channels c ON c.id = t.channel_id
        WHERE t.id = NEW.thread_id AND c.organization_id = NEW.organization_id;
      IF built_in_agent THEN
        IF agent_kind_value = 'personal_assistant' THEN
          home_prefix := 'pa:' || NEW.organization_id || ':' || NEW.principal_user_id || ':';
          IF home_type IS DISTINCT FROM 'personal_assistant' THEN
            RAISE EXCEPTION 'agent_todo_private_home_required' USING ERRCODE = '23514';
          END IF;
        ELSE
          home_prefix := 'gagent:' || agent_slug || ':' || NEW.organization_id || ':'
            || NEW.principal_user_id || ':';
          IF home_type IS DISTINCT FROM 'system_agent' THEN
            RAISE EXCEPTION 'agent_todo_private_home_required' USING ERRCODE = '23514';
          END IF;
        END IF;
        IF home_key IS NULL
          OR left(home_key, length(home_prefix)) IS DISTINCT FROM home_prefix
          OR substring(home_key FROM length(home_prefix) + 1) !~ '^[0-9a-fA-F-]{36}$' THEN
          RAISE EXCEPTION 'agent_todo_private_home_required' USING ERRCODE = '23514';
        END IF;
      ELSE
        IF home_channel_type IS DISTINCT FROM 'dm'
          OR home_visibility IS DISTINCT FROM 'private'
          OR home_type IS NOT NULL OR home_deleted_at IS NOT NULL
          OR home_archived_at IS NOT NULL
          OR NOT EXISTS (SELECT 1 FROM projects p WHERE p.id = home_project_id
            AND (p.team_id = NEW.team_id OR (p.team_id IS NULL AND EXISTS (
              SELECT 1 FROM teams tm WHERE tm.project_id = p.id AND tm.id = NEW.team_id))))
          OR (SELECT count(*) FROM channel_members cm WHERE cm.channel_id = home_channel_id) <> 1
          OR NOT EXISTS (SELECT 1 FROM channel_members cm WHERE cm.channel_id = home_channel_id
            AND cm.user_id = NEW.principal_user_id)
          OR (SELECT count(*) FROM agent_bindings ab WHERE ab.channel_id = home_channel_id) <> 1
          OR NOT EXISTS (SELECT 1 FROM agent_bindings ab WHERE ab.channel_id = home_channel_id
            AND ab.agent_id = NEW.agent_id) THEN
          RAISE EXCEPTION 'agent_todo_private_home_required' USING ERRCODE = '23514';
        END IF;
        IF agent_visibility_value = 'private' THEN
          IF agent_owner IS DISTINCT FROM NEW.principal_user_id
            OR home_key IS DISTINCT FROM ('agent:' || NEW.organization_id || ':'
              || NEW.principal_user_id || ':' || NEW.agent_id) THEN
            RAISE EXCEPTION 'agent_todo_private_home_required' USING ERRCODE = '23514';
          END IF;
        ELSIF home_key IS DISTINCT FROM (NEW.organization_id || ':' || NEW.team_id || ':'
          || NEW.principal_user_id || ':agent:' || NEW.agent_id) THEN
          RAISE EXCEPTION 'agent_todo_private_home_required' USING ERRCODE = '23514';
        END IF;
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END $$;
