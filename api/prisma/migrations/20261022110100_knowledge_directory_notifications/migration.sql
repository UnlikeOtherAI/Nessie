-- Metadata producers live at the storage owner: HTTP, worker tools, imports,
-- transfers and provisioning share these tables. NOTIFY commits or rolls back
-- with the write and uses the existing non-durable team WebSocket lane.
CREATE FUNCTION nessie_knowledge_directory_team(resource jsonb) RETURNS uuid
LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN resource->>'owner_agent_id' IS NOT NULL THEN
    (SELECT a.team_id FROM agents a WHERE a.id = (resource->>'owner_agent_id')::uuid
      AND a.organization_id = (resource->>'organization_id')::uuid)
  ELSE
    (SELECT COALESCE(p.team_id, (SELECT t.id FROM teams t WHERE t.project_id = p.id
      AND NOT t.system_managed ORDER BY t.created_at, t.id LIMIT 1))
     FROM projects p WHERE p.id = (resource->>'project_id')::uuid
       AND p.organization_id = (resource->>'organization_id')::uuid AND NOT p.channel_root)
  END
$$;

CREATE FUNCTION nessie_knowledge_directory_changed() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  resource jsonb;
  previous jsonb;
  space_record jsonb;
  old_space_record jsonb;
  target_team uuid;
  old_team uuid;
  payload jsonb;
BEGIN
  IF TG_OP = 'DELETE' THEN resource := to_jsonb(OLD); ELSE resource := to_jsonb(NEW); END IF;
  IF TG_OP = 'UPDATE' THEN
    previous := to_jsonb(OLD);
    -- Autosave body/version churn cannot rename or move a menu row. Avoid
    -- notifying every connected tab for each keystroke.
    IF TG_TABLE_NAME = 'knowledge_pages' AND
      (resource - ARRAY['updated_at','revision','open_version_id','published_version_id']) =
      (previous - ARRAY['updated_at','revision','open_version_id','published_version_id']) THEN RETURN NEW; END IF;
    IF TG_TABLE_NAME = 'knowledge_spaces' AND
      (resource - 'updated_at') = (previous - 'updated_at') THEN RETURN NEW; END IF;
  END IF;
  IF TG_TABLE_NAME = 'knowledge_spaces' THEN
    space_record := resource;
    payload := jsonb_build_object('kind', 'knowledge-space', 'id', resource->>'id');
  ELSE
    SELECT to_jsonb(s) INTO space_record FROM knowledge_spaces s WHERE s.id = (resource->>'space_id')::uuid;
    IF TG_TABLE_NAME = 'knowledge_pages' THEN
      payload := jsonb_build_object('kind','knowledge-page','id',resource->>'id','spaceId',resource->>'space_id');
      IF TG_OP = 'UPDATE' AND previous->>'space_id' IS DISTINCT FROM resource->>'space_id' THEN
        payload := payload || jsonb_build_object('previousSpaceId', previous->>'space_id');
        SELECT to_jsonb(s) INTO old_space_record FROM knowledge_spaces s WHERE s.id = (previous->>'space_id')::uuid;
      END IF;
    ELSIF TG_TABLE_NAME = 'knowledge_page_shares' THEN
      payload := jsonb_build_object('kind','knowledge-page','id',resource->>'page_id','spaceId',resource->>'space_id');
    ELSE
      payload := jsonb_build_object('kind','knowledge-space','id',resource->>'space_id');
    END IF;
  END IF;
  target_team := nessie_knowledge_directory_team(space_record);
  IF target_team IS NOT NULL THEN
    PERFORM nessie_notify_directory((resource->>'organization_id')::uuid,target_team,payload);
  END IF;
  IF old_space_record IS NOT NULL THEN
    old_team := nessie_knowledge_directory_team(old_space_record);
    IF old_team IS NOT NULL AND old_team IS DISTINCT FROM target_team THEN
      PERFORM nessie_notify_directory((resource->>'organization_id')::uuid,old_team,payload);
    END IF;
  END IF;
  RETURN NULL;
END $$;

CREATE TRIGGER knowledge_pages_directory_changed AFTER INSERT OR UPDATE OR DELETE ON knowledge_pages
FOR EACH ROW EXECUTE FUNCTION nessie_knowledge_directory_changed();
CREATE TRIGGER knowledge_spaces_directory_changed AFTER INSERT OR UPDATE OR DELETE ON knowledge_spaces
FOR EACH ROW EXECUTE FUNCTION nessie_knowledge_directory_changed();
CREATE TRIGGER knowledge_space_members_directory_changed AFTER INSERT OR UPDATE OR DELETE ON knowledge_space_members
FOR EACH ROW EXECUTE FUNCTION nessie_knowledge_directory_changed();
CREATE TRIGGER knowledge_page_shares_directory_changed AFTER INSERT OR UPDATE OR DELETE ON knowledge_page_shares
FOR EACH ROW EXECUTE FUNCTION nessie_knowledge_directory_changed();
