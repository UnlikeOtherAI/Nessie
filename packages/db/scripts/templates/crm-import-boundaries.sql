-- Only source-registered document UUIDs become local references. Other CRM IDs remain provider data.
CREATE FUNCTION security.normalize_customer_import_source() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,security AS $source$
DECLARE s jsonb := security.require_team_scope(); item text; expected_page uuid; expected_version uuid;
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF s->>'principalKind'<>'user' OR s->>'authorityKind'<>'human_session'
   OR NEW.owner_subject IS DISTINCT FROM s->>'principalId' THEN
  RAISE EXCEPTION 'Original import owner required' USING ERRCODE='23514';
 END IF;
 IF TG_OP='UPDATE' THEN
  FOREACH item IN ARRAY ARRAY['owner_subject','authority_id','authority_updated_at','provider','source',
    'source_hash','source_page_id','source_version_id','source_attachment_id','source_attachment_fingerprint'] LOOP
   IF to_jsonb(NEW)->item IS DISTINCT FROM to_jsonb(OLD)->item THEN
    RAISE EXCEPTION 'Immutable import source' USING ERRCODE='23514';
   END IF;
  END LOOP;
 END IF;
 IF jsonb_typeof(NEW.source) IS DISTINCT FROM 'object'
  OR NOT NEW.source ?& ARRAY['kind','filename','hash','pageId','versionId','savedAt','native']
  OR EXISTS(SELECT 1 FROM jsonb_object_keys(NEW.source) k
    WHERE k NOT IN ('kind','filename','hash','pageId','versionId','savedAt','native'))
  OR jsonb_typeof(NEW.source->'filename') IS DISTINCT FROM 'string'
  OR jsonb_typeof(NEW.source->'hash') IS DISTINCT FROM 'string'
  OR jsonb_typeof(NEW.source->'native') IS DISTINCT FROM 'boolean'
  OR jsonb_typeof(NEW.source->'savedAt') NOT IN ('string','null')
  OR NEW.source->>'hash' IS DISTINCT FROM NEW.source_hash THEN
  RAISE EXCEPTION 'Closed import source required' USING ERRCODE='23514';
 END IF;
 IF NEW.source->>'kind'='upload' THEN
  IF NEW.source->'pageId' IS DISTINCT FROM 'null'::jsonb OR NEW.source->'versionId' IS DISTINCT FROM 'null'::jsonb
    OR NEW.source_page_id IS NOT NULL OR NEW.source_version_id IS NOT NULL
    OR NEW.source_attachment_id IS NOT NULL OR NEW.source_attachment_fingerprint IS NOT NULL THEN
   RAISE EXCEPTION 'Upload has no local document reference' USING ERRCODE='23514';
  END IF;
 ELSIF NEW.source->>'kind'='document' THEN
  IF jsonb_typeof(NEW.source->'pageId') IS DISTINCT FROM 'string'
   OR jsonb_typeof(NEW.source->'versionId') IS DISTINCT FROM 'string'
   OR NEW.source_attachment_id IS NULL OR NEW.source_attachment_fingerprint IS NULL THEN
   RAISE EXCEPTION 'Exact immutable document source required' USING ERRCODE='23514';
  END IF;
  expected_page := (NEW.source->>'pageId')::uuid; expected_version := (NEW.source->>'versionId')::uuid;
  IF (NEW.source_page_id IS NOT NULL AND NEW.source_page_id<>expected_page)
   OR (NEW.source_version_id IS NOT NULL AND NEW.source_version_id<>expected_version) THEN
   RAISE EXCEPTION 'Document projection mismatch' USING ERRCODE='23514';
  END IF;
  NEW.source_page_id := expected_page; NEW.source_version_id := expected_version;
 ELSE RAISE EXCEPTION 'Unknown import source' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
EXCEPTION WHEN invalid_text_representation THEN
 RAISE EXCEPTION 'Invalid document source' USING ERRCODE='23514';
END $source$;
REVOKE ALL ON FUNCTION security.normalize_customer_import_source() FROM PUBLIC;

CREATE FUNCTION security.customer_import_pins_visible(org uuid,team uuid,authority uuid,stamp timestamp,
 provider text,page uuid,version uuid,attachment uuid,fingerprint text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $pins$
DECLARE s jsonb := security.verified_scope(); current_fingerprint text;
BEGIN
 IF s IS NULL OR s->>'principalKind'<>'user' OR s->>'authorityKind'<>'human_session'
  OR org::text IS DISTINCT FROM s->>'organizationId' OR team::text IS DISTINCT FROM s->>'teamId'
  OR NOT EXISTS(SELECT 1 FROM public.comms_crm_authorities a WHERE a.id=authority
    AND a.organization_id=org AND a.team_id=team AND a.isolation_state='active'
    AND a.provider::text=customer_import_pins_visible.provider AND a.updated_at=stamp) THEN RETURN false; END IF;
 IF page IS NULL AND version IS NULL AND attachment IS NULL AND fingerprint IS NULL THEN RETURN true; END IF;
 IF page IS NULL OR version IS NULL OR attachment IS NULL OR fingerprint IS NULL
  OR NOT EXISTS(SELECT 1 FROM public.knowledge_pages p JOIN public.knowledge_page_versions v ON v.page_id=p.id
    JOIN public.attachments a ON a.id=v.attachment_id
    WHERE p.id=page AND v.id=version AND a.id=attachment
    AND p.organization_id=org AND p.team_id=team AND p.isolation_state='active'
    AND v.organization_id=org AND v.team_id=team AND v.isolation_state='active'
    AND a.organization_id=org AND a.team_id=team AND a.isolation_state='active')
  OR NOT security.private_pa_knowledge_pages_visible(page)
  OR NOT security.private_pa_knowledge_page_versions_visible(version)
  OR NOT security.private_pa_attachments_visible(attachment) THEN RETURN false; END IF;
 -- CRM has no private-conversation audience. No inherited private disclosure may enter staging.
 IF EXISTS(SELECT 1 FROM public.knowledge_page_version_disclosure_sources d WHERE d.version_id=version)
  OR EXISTS(SELECT 1 FROM public.knowledge_page_version_basis_scopes b WHERE b.version_id=version
    AND NOT ((b.scope_type='organization' AND b.scope_id=org) OR (b.scope_type='team' AND b.scope_id=team)))
 THEN RETURN false; END IF;
 -- Same literal metadata/order as importAttachmentFingerprint; no attachment bytes are read.
 SELECT encode(public.digest(convert_to('{"id":'||to_json(a.id::text)::text
   ||',"storageKey":'||to_json(a.storage_key)::text||',"contentDigest":'||COALESCE(to_json(a.content_digest)::text,'null')
   ||',"contentByteLength":'||COALESCE(to_json(a.content_byte_length)::text,'null')
   ||',"sizeBytes":'||to_json(a.size_bytes::text)::text||',"createdAt":'
   ||to_json(to_char(a.created_at,'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))::text||'}','UTF8'),'sha256'),'hex')
  INTO current_fingerprint FROM public.attachments a WHERE a.id=attachment
   AND a.organization_id=org AND a.team_id=team AND a.isolation_state='active';
 RETURN current_fingerprint IS NOT NULL AND current_fingerprint=fingerprint;
END $pins$;
ALTER FUNCTION security.customer_import_pins_visible(uuid,uuid,uuid,timestamp,text,uuid,uuid,uuid,text)
 OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.customer_import_pins_visible(uuid,uuid,uuid,timestamp,text,uuid,uuid,uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.customer_import_pins_visible(uuid,uuid,uuid,timestamp,text,uuid,uuid,uuid,text)
 TO nessie_runtime,nessie_reference_guard_owner;

CREATE FUNCTION security.customer_import_row_visible(batch uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $row$
DECLARE s jsonb := security.verified_scope();
BEGIN
 RETURN s IS NOT NULL AND EXISTS(SELECT 1 FROM public.comms_customer_import_batches b WHERE b.id=batch
  AND b.organization_id::text=s->>'organizationId' AND b.team_id::text=s->>'teamId' AND b.isolation_state='active'
  AND s->>'principalKind'='user' AND s->>'authorityKind'='human_session' AND b.owner_subject=s->>'principalId'
  AND security.customer_import_pins_visible(b.organization_id,b.team_id,b.authority_id,b.authority_updated_at,
    b.provider::text,b.source_page_id,b.source_version_id,b.source_attachment_id,b.source_attachment_fingerprint));
END $row$;
ALTER FUNCTION security.customer_import_row_visible(uuid) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.customer_import_row_visible(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.customer_import_row_visible(uuid) TO nessie_runtime;


CREATE FUNCTION security.guard_customer_import_record_key() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $key$
DECLARE expected_provider text; expected_org text; expected_team text;
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NEW.record_key IS NULL OR NEW.record_key='null'::jsonb THEN RETURN NEW; END IF;
 IF jsonb_typeof(NEW.record_key) IS DISTINCT FROM 'object'
  OR NOT NEW.record_key ?& ARRAY['provider','orgId','teamId','recordId']
  OR EXISTS(SELECT 1 FROM jsonb_object_keys(NEW.record_key) k WHERE k NOT IN ('provider','orgId','teamId','recordId'))
  OR EXISTS(SELECT 1 FROM jsonb_each(NEW.record_key) e WHERE jsonb_typeof(e.value)<>'string' OR length(e.value#>>'{}')=0) THEN
  RAISE EXCEPTION 'Closed CRM record key required' USING ERRCODE='23514';
 END IF;
 SELECT a.provider::text,COALESCE(a.external_org_id,a.organization_id::text),COALESCE(a.external_team_id,a.team_id::text)
  INTO expected_provider,expected_org,expected_team FROM public.comms_customer_import_batches b
  JOIN public.comms_crm_authorities a ON a.id=b.authority_id AND a.organization_id=b.organization_id AND a.team_id=b.team_id
  WHERE b.id=NEW.batch_id AND b.organization_id=NEW.organization_id AND b.team_id=NEW.team_id
   AND b.isolation_state='active' AND a.isolation_state='active';
 IF expected_provider IS NULL OR NEW.record_key->>'provider' IS DISTINCT FROM expected_provider
  OR NEW.record_key->>'orgId' IS DISTINCT FROM expected_org OR NEW.record_key->>'teamId' IS DISTINCT FROM expected_team THEN
  RAISE EXCEPTION 'Original provider authority key required' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $key$;
ALTER FUNCTION security.guard_customer_import_record_key() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.guard_customer_import_record_key() FROM PUBLIC;
CREATE TRIGGER isolation_016_record_key BEFORE INSERT OR UPDATE ON public.comms_customer_import_rows
 FOR EACH ROW EXECUTE FUNCTION security.guard_customer_import_record_key();

CREATE FUNCTION security.capture_prepared_editor_session() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,security AS $editor$
DECLARE s jsonb; item text;
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF TG_OP='UPDATE' THEN
  FOREACH item IN ARRAY ARRAY['prepared_editor_user_id','prepared_editor_token_version','prepared_editor_uoa_subject',
    'prepared_editor_uoa_token_version','prepared_editor_session_id','prepared_editor_scope_generation'] LOOP
   IF to_jsonb(NEW)->item IS DISTINCT FROM to_jsonb(OLD)->item THEN
    RAISE EXCEPTION 'Immutable prepared editor' USING ERRCODE='23514';
   END IF;
  END LOOP;
  IF NEW.status IN ('consented_pending_activation','active') AND
   (NEW.prepared_editor_session_id IS NULL OR NEW.prepared_editor_scope_generation IS NULL) THEN
   RAISE EXCEPTION 'Historical consent cannot activate' USING ERRCODE='23514';
  END IF;
  IF NEW.status='active' AND OLD.status<>'active' THEN
   s := security.require_team_scope();
   IF s->>'principalKind'<>'user' OR s->>'authorityKind'<>'human_session'
    OR NEW.prepared_editor_user_id::text IS DISTINCT FROM s->>'principalId'
    OR NEW.prepared_editor_session_id::text IS DISTINCT FROM s->>'authorityRef'
    OR NEW.prepared_editor_scope_generation::text IS DISTINCT FROM s->>'authorityFence' THEN
    RAISE EXCEPTION 'Original prepared editor activation required' USING ERRCODE='23514';
   END IF;
  END IF;
 ELSE
  s := security.require_team_scope();
  IF NEW.prepared_editor_user_id IS NOT NULL THEN
   IF s->>'principalKind'<>'user' OR s->>'authorityKind'<>'human_session'
    OR NEW.prepared_editor_user_id::text IS DISTINCT FROM s->>'principalId'
    OR NEW.prepared_editor_token_version::text IS DISTINCT FROM s->>'subjectVersion'
    OR (NEW.prepared_editor_session_id IS NOT NULL AND NEW.prepared_editor_session_id::text<>s->>'authorityRef')
    OR (NEW.prepared_editor_scope_generation IS NOT NULL AND NEW.prepared_editor_scope_generation::text<>s->>'authorityFence') THEN
    RAISE EXCEPTION 'Original editor session required' USING ERRCODE='23514';
   END IF;
   NEW.prepared_editor_session_id := (s->>'authorityRef')::uuid;
   NEW.prepared_editor_scope_generation := (s->>'authorityFence')::bigint;
  ELSIF NEW.prepared_editor_session_id IS NOT NULL OR NEW.prepared_editor_scope_generation IS NOT NULL THEN
   RAISE EXCEPTION 'Editor session requires original editor' USING ERRCODE='23514';
  END IF;
 END IF;
 RETURN NEW;
END $editor$;
REVOKE ALL ON FUNCTION security.capture_prepared_editor_session() FROM PUBLIC;
CREATE TRIGGER isolation_015_prepared_editor BEFORE INSERT OR UPDATE ON public.agent_local_inference_bindings
 FOR EACH ROW EXECUTE FUNCTION security.capture_prepared_editor_session();
