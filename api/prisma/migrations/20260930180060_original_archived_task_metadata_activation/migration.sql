-- Exact original reviewed Task metadata stamp; archived content predicates stay unchanged.
DO $original_guard$
DECLARE target oid:='public.protect_archived_board_tasks()'::regprocedure; original_attributes jsonb; original_signature text;
 original_owner oid; original_acl aclitem[];
BEGIN
 SELECT to_jsonb(p)-'prosrc',p.proargtypes::text,p.proowner,p.proacl
  INTO original_attributes,original_signature,original_owner,original_acl
  FROM pg_proc p WHERE p.oid=target;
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
  PERFORM 1 FROM public.projects WHERE id = project FOR UPDATE;
  IF TG_OP <> ''INSERT'' THEN old_board := OLD.board_id; END IF;
  IF TG_OP <> ''DELETE'' THEN new_board := NEW.board_id; END IF;
  IF EXISTS (SELECT 1 FROM public.projects WHERE id = project) AND EXISTS (SELECT 1 FROM public.boards WHERE id IN (old_board, new_board) AND archived_at IS NOT NULL) THEN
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
 previous_row jsonb; proposed_row jsonb; activation record;
BEGIN
 -- Archived content stays frozen; only this actual reviewed native row permit
 -- can stamp its original ownership/state sidecars during offline activation.
 IF TG_OP=''UPDATE'' AND TG_TABLE_SCHEMA=''public'' AND TG_TABLE_NAME=''tasks''
  AND pg_has_role(session_user,''nessie_data_owner'',''MEMBER'') THEN
  previous_row:=to_jsonb(OLD); proposed_row:=to_jsonb(NEW);
  IF proposed_row->''active_reference_state''=''null''::jsonb
   AND (proposed_row-ARRAY[''organization_id'',''team_id'',''isolation_state'',''active_reference_state''])
    IS NOT DISTINCT FROM (previous_row-ARRAY[''organization_id'',''team_id'',''isolation_state'',''active_reference_state'']) THEN
   SELECT r.snapshot,r.decision INTO activation FROM security.offline_activation_permits p
    JOIN security.offline_activation_rows r ON r.batch_id=p.batch_id AND r.row_key=p.row_key
    JOIN security.offline_activation_batches b ON b.id=p.batch_id AND b.preview_digest=p.preview_digest
    WHERE p.backend_pid=pg_backend_pid() AND p.transaction_id=txid_current()
     AND p.row_key=''tasks:''||encode(public.digest(jsonb_build_array(OLD.id)::text,''sha256''),''hex'')
     AND r.applied_at IS NULL AND b.state=''preview'' FOR SHARE OF p,r,b;
   IF FOUND AND activation.snapshot->>''revisionDigest''
    =encode(public.digest(previous_row::text,''sha256''),''hex'') THEN
    IF activation.decision->>''disposition''=''quarantine''
     AND proposed_row->>''isolation_state''=''sealed''
     AND (proposed_row-ARRAY[''isolation_state'',''active_reference_state''])
      IS NOT DISTINCT FROM (previous_row-ARRAY[''isolation_state'',''active_reference_state'']) THEN RETURN NEW; END IF;
    IF activation.decision->>''disposition''=''eligible'' AND proposed_row->>''isolation_state''=''active''
     AND proposed_row->>''organization_id''=activation.decision->''owner''->>''organizationId''
     AND proposed_row->>''team_id''=activation.decision->''owner''->>''teamId''
     AND (previous_row->>''organization_id'' IS NULL
      OR previous_row->''organization_id'' IS NOT DISTINCT FROM proposed_row->''organization_id'')
     AND (previous_row->>''team_id'' IS NULL
      OR previous_row->''team_id'' IS NOT DISTINCT FROM proposed_row->''team_id'') THEN RETURN NEW; END IF;
   END IF;
  END IF;
 END IF;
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
 IF (SELECT to_jsonb(p)-'prosrc' FROM pg_proc p WHERE p.oid=target) IS DISTINCT FROM original_attributes THEN
  RAISE EXCEPTION 'Original board guard attributes changed' USING ERRCODE='23514'; END IF;
 UPDATE security.protected_catalogue c SET definition_digest=security.function_contract_digest(target)
  WHERE c.schema_name='public' AND c.object_name='protect_archived_board_tasks'
   AND c.object_kind='function' AND c.signature=original_signature;
END $original_guard$;
