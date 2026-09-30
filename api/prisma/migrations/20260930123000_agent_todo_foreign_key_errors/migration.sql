CREATE OR REPLACE FUNCTION assert_agent_todo_principal_scope() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  private_agent BOOLEAN;
  agent_slug TEXT;
  agent_kind_value TEXT;
  template_principal UUID;
  home_key TEXT;
  home_type TEXT;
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
        IF home_type IS DISTINCT FROM 'personal_assistant'
          OR home_key IS DISTINCT FROM ('pa:' || NEW.organization_id || ':' || NEW.principal_user_id) THEN
          RAISE EXCEPTION 'agent_todo_private_home_required' USING ERRCODE = '23514';
        END IF;
      ELSE
        IF home_type IS DISTINCT FROM 'system_agent'
          OR home_key IS DISTINCT FROM ('gagent:' || agent_slug || ':' || NEW.organization_id || ':' || NEW.principal_user_id) THEN
          RAISE EXCEPTION 'agent_todo_private_home_required' USING ERRCODE = '23514';
        END IF;
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END $$;
