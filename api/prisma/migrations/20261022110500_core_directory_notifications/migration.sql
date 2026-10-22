-- One metadata publisher covers HTTP, worker tools and direct transactional
-- provisioning. The existing team lane carries IDs only and delivers at commit.
CREATE FUNCTION nessie_directory_project_team(project_id uuid, org_id uuid) RETURNS uuid
LANGUAGE sql STABLE AS $$
  SELECT COALESCE(p.team_id, (SELECT t.id FROM teams t
    WHERE t.project_id = p.id AND NOT t.system_managed ORDER BY t.created_at,t.id LIMIT 1))
  FROM projects p WHERE p.id=project_id AND p.organization_id=org_id
$$;

CREATE FUNCTION nessie_core_directory_changed() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE resource jsonb; previous jsonb; payload jsonb; team_id uuid; old_team_id uuid; org_id uuid;
BEGIN
  resource := CASE WHEN TG_OP='DELETE' THEN to_jsonb(OLD) ELSE to_jsonb(NEW) END;
  previous := CASE WHEN TG_OP='UPDATE' THEN to_jsonb(OLD) ELSE NULL END;
  org_id := (resource->>'organization_id')::uuid;
  IF TG_TABLE_NAME='agents' THEN
    payload := jsonb_build_object('kind','agent','id',resource->>'id');
    team_id := (resource->>'team_id')::uuid;
    IF team_id IS NULL THEN
      -- Shared system agents have no owning team, but each existing human
      -- team's entitled catalogue still needs to discover its new row.
      FOR team_id IN SELECT t.id FROM teams t JOIN projects p ON p.id=t.project_id
        WHERE p.organization_id=org_id AND NOT t.system_managed LOOP
        PERFORM nessie_notify_directory(org_id,team_id,payload);
      END LOOP;
    ELSE
      PERFORM nessie_notify_directory(org_id,team_id,payload);
    END IF;
    IF previous IS NOT NULL AND previous->>'team_id' IS DISTINCT FROM resource->>'team_id' THEN
      PERFORM nessie_notify_directory(org_id,(previous->>'team_id')::uuid,payload);
    END IF;
  ELSE
    payload := jsonb_build_object('kind',CASE WHEN TG_TABLE_NAME='channels' THEN 'channel' ELSE 'project' END,
      'id',resource->>'id');
    IF TG_TABLE_NAME='channels' THEN
      team_id := CASE WHEN resource->>'system_channel_type'='client_channel' THEN (resource->>'team_id')::uuid
        ELSE nessie_directory_project_team((resource->>'project_id')::uuid,org_id) END;
      IF previous IS NOT NULL THEN old_team_id :=
        CASE WHEN previous->>'system_channel_type'='client_channel' THEN (previous->>'team_id')::uuid
        ELSE nessie_directory_project_team((previous->>'project_id')::uuid,org_id) END;
      END IF;
    ELSE
      IF (resource->>'channel_root')::boolean THEN RETURN NULL; END IF;
      team_id := COALESCE((resource->>'team_id')::uuid,nessie_directory_project_team((resource->>'id')::uuid,org_id));
      IF previous IS NOT NULL THEN old_team_id := COALESCE((previous->>'team_id')::uuid,
        nessie_directory_project_team((previous->>'id')::uuid,org_id)); END IF;
    END IF;
    PERFORM nessie_notify_directory(org_id,team_id,payload);
    IF old_team_id IS NOT NULL AND old_team_id IS DISTINCT FROM team_id THEN
      PERFORM nessie_notify_directory(org_id,old_team_id,payload);
    END IF;
  END IF;
  RETURN NULL;
END $$;

CREATE TRIGGER agents_directory_insert_delete AFTER INSERT OR DELETE ON agents
FOR EACH ROW EXECUTE FUNCTION nessie_core_directory_changed();
CREATE TRIGGER agents_directory_metadata AFTER UPDATE ON agents FOR EACH ROW
WHEN ((OLD.name,OLD.owner_user_id,OLD.visibility,OLD.team_id,OLD.deleted_at)
  IS DISTINCT FROM (NEW.name,NEW.owner_user_id,NEW.visibility,NEW.team_id,NEW.deleted_at))
EXECUTE FUNCTION nessie_core_directory_changed();
CREATE TRIGGER channels_directory_insert_delete AFTER INSERT OR DELETE ON channels
FOR EACH ROW EXECUTE FUNCTION nessie_core_directory_changed();
CREATE TRIGGER channels_directory_metadata AFTER UPDATE ON channels FOR EACH ROW
WHEN ((OLD.label,OLD.visibility,OLD.archived_at,OLD.deleted_at,OLD.project_id,OLD.team_id)
  IS DISTINCT FROM (NEW.label,NEW.visibility,NEW.archived_at,NEW.deleted_at,NEW.project_id,NEW.team_id))
EXECUTE FUNCTION nessie_core_directory_changed();
CREATE TRIGGER projects_directory_insert_delete AFTER INSERT OR DELETE ON projects
FOR EACH ROW EXECUTE FUNCTION nessie_core_directory_changed();
CREATE TRIGGER projects_directory_metadata AFTER UPDATE ON projects FOR EACH ROW
WHEN ((OLD.name,OLD.visibility,OLD.avatar_emoji,OLD.avatar_attachment_id,OLD.team_id,OLD.deleted_at)
  IS DISTINCT FROM (NEW.name,NEW.visibility,NEW.avatar_emoji,NEW.avatar_attachment_id,NEW.team_id,NEW.deleted_at))
EXECUTE FUNCTION nessie_core_directory_changed();

CREATE FUNCTION nessie_directory_entitlement_changed() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE resource jsonb; room record; project record;
BEGIN
  resource := CASE WHEN TG_OP='DELETE' THEN to_jsonb(OLD) ELSE to_jsonb(NEW) END;
  IF TG_TABLE_NAME='project_members' THEN
    SELECT p.id,p.organization_id,COALESCE(p.team_id,nessie_directory_project_team(p.id,p.organization_id)) team_id
      INTO project FROM projects p WHERE p.id=(resource->>'project_id')::uuid AND NOT p.channel_root;
    IF FOUND THEN PERFORM nessie_notify_directory(project.organization_id,project.team_id,
      jsonb_build_object('kind','project','id',project.id)); END IF;
  ELSE
    SELECT c.id,c.organization_id,CASE WHEN c.system_channel_type='client_channel' THEN c.team_id
      ELSE nessie_directory_project_team(c.project_id,c.organization_id) END team_id
      INTO room FROM channels c WHERE c.id=(resource->>'channel_id')::uuid;
    IF FOUND THEN
      PERFORM nessie_notify_directory(room.organization_id,room.team_id,
        jsonb_build_object('kind','channel','id',room.id));
      IF TG_TABLE_NAME='agent_bindings' THEN PERFORM nessie_notify_directory(room.organization_id,room.team_id,
        jsonb_build_object('kind','agent','id',resource->>'agent_id')); END IF;
    END IF;
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER channel_member_directory_change AFTER INSERT OR DELETE ON channel_members
FOR EACH ROW EXECUTE FUNCTION nessie_directory_entitlement_changed();
CREATE TRIGGER agent_binding_directory_change AFTER INSERT OR DELETE ON agent_bindings
FOR EACH ROW EXECUTE FUNCTION nessie_directory_entitlement_changed();
CREATE TRIGGER project_member_directory_change AFTER INSERT OR UPDATE OR DELETE ON project_members
FOR EACH ROW EXECUTE FUNCTION nessie_directory_entitlement_changed();
