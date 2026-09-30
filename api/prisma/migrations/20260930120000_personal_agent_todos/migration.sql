-- A built-in agent is shared configuration; its working inventory is personal.
ALTER TABLE agent_todo_templates ADD COLUMN principal_user_id UUID;
ALTER TABLE agent_todos ADD COLUMN principal_user_id UUID;
ALTER TABLE agent_todo_templates ADD CONSTRAINT agent_todo_templates_principal_user_id_fkey
  FOREIGN KEY (principal_user_id) REFERENCES users(id) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE agent_todos ADD CONSTRAINT agent_todos_principal_user_id_fkey
  FOREIGN KEY (principal_user_id) REFERENCES users(id) ON DELETE CASCADE ON UPDATE CASCADE;
DROP INDEX agent_todo_templates_organization_id_agent_id_status_idx;
DROP INDEX agent_todos_organization_id_agent_id_status_idx;
CREATE INDEX agent_todo_templates_principal_inventory_idx
  ON agent_todo_templates(organization_id, agent_id, principal_user_id, status);
CREATE INDEX agent_todos_principal_inventory_idx
  ON agent_todos(organization_id, agent_id, principal_user_id, status);

CREATE FUNCTION assert_agent_todo_principal_scope() RETURNS trigger LANGUAGE plpgsql AS $$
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
CREATE TRIGGER agent_todo_template_scope BEFORE INSERT OR UPDATE ON agent_todo_templates
  FOR EACH ROW EXECUTE FUNCTION assert_agent_todo_principal_scope();
CREATE TRIGGER agent_todo_scope BEFORE INSERT OR UPDATE ON agent_todos
  FOR EACH ROW EXECUTE FUNCTION assert_agent_todo_principal_scope();

-- Legacy unscoped built-in records are deliberately not reassigned to a person.
UPDATE agents SET todos_enabled = TRUE
  WHERE agent_kind = 'personal_assistant' OR system_slug IS NOT NULL;
