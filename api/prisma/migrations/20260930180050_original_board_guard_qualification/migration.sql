-- Exactly three native qualifications; no source, predicate, owner or ACL change.
DO $original_guard$
DECLARE target oid:='public.protect_archived_board_tasks()'::regprocedure; original_owner oid; original_acl aclitem[]; original_signature text;
 original_attributes jsonb;
BEGIN
 SELECT p.proowner,p.proacl,p.proargtypes::text,to_jsonb(p)-'prosrc'
  INTO original_owner,original_acl,original_signature,original_attributes FROM pg_proc p WHERE p.oid=target;
 IF (SELECT prosrc FROM pg_proc WHERE oid=target) IS DISTINCT FROM '
DECLARE project UUID; old_board UUID; new_board UUID;
BEGIN
  IF current_user=''nessie_dispatch_broker_owner'' AND TG_OP=''UPDATE'' THEN
   IF security.dispatch_maintenance_write_permitted(''tasks'',''update'',(to_jsonb(OLD)-''active_reference_state''),(to_jsonb(NEW)-''active_reference_state''))
    AND NOT EXISTS(SELECT 1 FROM public.boards b WHERE b.id=NEW.board_id AND b.archived_at IS NOT NULL) THEN
    RETURN NEW;
   END IF;
  END IF;
  project := CASE WHEN TG_OP = ''DELETE'' THEN OLD.project_id ELSE NEW.project_id END;
  PERFORM 1 FROM projects WHERE id = project FOR UPDATE;
  IF TG_OP <> ''INSERT'' THEN old_board := OLD.board_id; END IF;
  IF TG_OP <> ''DELETE'' THEN new_board := NEW.board_id; END IF;
  IF EXISTS (SELECT 1 FROM projects WHERE id = project) AND EXISTS (SELECT 1 FROM boards WHERE id IN (old_board, new_board) AND archived_at IS NOT NULL) THEN
    RAISE EXCEPTION ''BOARD_ARCHIVED'';
  END IF;
  IF TG_OP = ''DELETE'' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
'
  OR NOT EXISTS(SELECT 1 FROM security.protected_catalogue c WHERE c.schema_name='public'
   AND c.object_name='protect_archived_board_tasks' AND c.object_kind='function' AND c.signature=original_signature
   AND c.definition_digest=security.function_contract_digest(target)
   AND c.privilege_digest=encode(public.digest(COALESCE(original_acl::text,'')||':'||original_owner::text,'sha256'),'hex')) THEN
  RAISE EXCEPTION 'Exact registered original board guard required' USING ERRCODE='23514'; END IF;
 EXECUTE 'CREATE OR REPLACE FUNCTION public.protect_archived_board_tasks() RETURNS TRIGGER AS $$
DECLARE project UUID; old_board UUID; new_board UUID;
BEGIN
  IF current_user=''nessie_dispatch_broker_owner'' AND TG_OP=''UPDATE'' THEN
   IF security.dispatch_maintenance_write_permitted(''tasks'',''update'',(to_jsonb(OLD)-''active_reference_state''),(to_jsonb(NEW)-''active_reference_state''))
    AND NOT EXISTS(SELECT 1 FROM public.boards b WHERE b.id=NEW.board_id AND b.archived_at IS NOT NULL) THEN
    RETURN NEW;
   END IF;
  END IF;
  project := CASE WHEN TG_OP = ''DELETE'' THEN OLD.project_id ELSE NEW.project_id END;
  PERFORM 1 FROM public.projects WHERE id = project FOR UPDATE;
  IF TG_OP <> ''INSERT'' THEN old_board := OLD.board_id; END IF;
  IF TG_OP <> ''DELETE'' THEN new_board := NEW.board_id; END IF;
  IF EXISTS (SELECT 1 FROM public.projects WHERE id = project) AND EXISTS (SELECT 1 FROM public.boards WHERE id IN (old_board, new_board) AND archived_at IS NOT NULL) THEN
    RAISE EXCEPTION ''BOARD_ARCHIVED'';
  END IF;
  IF TG_OP = ''DELETE'' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;';
 IF EXISTS(SELECT 1 FROM pg_proc WHERE oid=target AND (proowner IS DISTINCT FROM original_owner
  OR proacl IS DISTINCT FROM original_acl)) THEN
  RAISE EXCEPTION 'Original board guard owner and ACL changed' USING ERRCODE='23514'; END IF;
 IF (SELECT to_jsonb(p)-'prosrc' FROM pg_proc p WHERE p.oid=target) IS DISTINCT FROM original_attributes THEN
  RAISE EXCEPTION 'Original board guard attributes changed' USING ERRCODE='23514'; END IF;
 UPDATE security.protected_catalogue c SET definition_digest=security.function_contract_digest(target)
  WHERE c.schema_name='public' AND c.object_name='protect_archived_board_tasks'
   AND c.object_kind='function' AND c.signature=original_signature;
END $original_guard$;
