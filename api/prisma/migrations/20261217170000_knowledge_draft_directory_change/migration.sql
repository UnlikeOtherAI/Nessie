CREATE OR REPLACE FUNCTION public.nessie_knowledge_directory_changed() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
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
  IF TG_TABLE_NAME = 'knowledge_page_versions' THEN
    SELECT to_jsonb(p) INTO resource FROM knowledge_pages p WHERE p.id = (resource->>'page_id')::uuid;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    previous := to_jsonb(OLD);
    IF TG_TABLE_NAME = 'knowledge_pages' AND
      (resource - ARRAY['updated_at','revision','open_version_id']) =
      (previous - ARRAY['updated_at','revision','open_version_id']) THEN RETURN NEW; END IF;
    IF TG_TABLE_NAME = 'knowledge_spaces' AND
      (resource - 'updated_at') = (previous - 'updated_at') THEN RETURN NEW; END IF;
  END IF;
  IF TG_TABLE_NAME = 'knowledge_spaces' THEN
    space_record := resource;
    IF TG_OP = 'UPDATE' THEN old_space_record := previous; END IF;
    payload := jsonb_build_object('kind', 'knowledge-space', 'id', resource->>'id');
  ELSE
    SELECT to_jsonb(s) INTO space_record FROM knowledge_spaces s WHERE s.id = (resource->>'space_id')::uuid;
    IF TG_TABLE_NAME IN ('knowledge_pages', 'knowledge_page_versions') THEN
      payload := jsonb_build_object('kind','knowledge-page','id',resource->>'id','spaceId',resource->>'space_id');
      IF TG_TABLE_NAME = 'knowledge_pages' AND TG_OP = 'UPDATE'
        AND previous->>'space_id' IS DISTINCT FROM resource->>'space_id' THEN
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
    PERFORM nessie_notify_directory((space_record->>'organization_id')::uuid,target_team,payload);
  END IF;
  IF old_space_record IS NOT NULL THEN
    old_team := nessie_knowledge_directory_team(old_space_record);
    IF old_team IS NOT NULL AND old_team IS DISTINCT FROM target_team THEN
      PERFORM nessie_notify_directory((old_space_record->>'organization_id')::uuid,old_team,payload);
    END IF;
  END IF;
  RETURN NULL;
END $$;

DROP TRIGGER knowledge_page_versions_directory_changed ON public.knowledge_page_versions;
CREATE TRIGGER knowledge_page_versions_directory_changed
  AFTER INSERT OR UPDATE OF draft_revision ON public.knowledge_page_versions
  FOR EACH ROW EXECUTE FUNCTION public.nessie_knowledge_directory_changed();
