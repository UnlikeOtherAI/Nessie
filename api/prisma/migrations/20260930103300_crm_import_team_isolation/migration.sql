-- Core33: exact-Team CRM/import ownership; original-human imports and editor consent lineage.
ALTER TABLE public."hubspot_sync_connections" ADD COLUMN isolation_state text NOT NULL DEFAULT 'sealed';
ALTER TABLE public."hubspot_sync_connections" ADD CONSTRAINT "iso33_hubspot_sync_connections_owner" CHECK(isolation_state IN ('active','sealed','quarantined') AND (isolation_state<>'active' OR (organization_id IS NOT NULL AND team_id IS NOT NULL)));
INSERT INTO security.quarantine_entries(table_name,row_locator,reason_code) SELECT 'hubspot_sync_connections',jsonb_build_object('id',id),'PREISOLATION_CRM_CONTENT_UNADMITTED' FROM public."hubspot_sync_connections";
REVOKE ALL ON public."hubspot_sync_connections" FROM PUBLIC;
ALTER TABLE public."hubspot_sync_connections" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."hubspot_sync_connections" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."hubspot_sync_connections" OWNER TO nessie_data_owner;
INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,model_name,model_class,org_column,team_column) VALUES('public','hubspot_sync_connections','table','HubspotSyncConnection','T','organization_id','team_id');
GRANT SELECT,INSERT,UPDATE,DELETE ON public."hubspot_sync_connections" TO nessie_runtime;
CREATE TRIGGER isolation_000_owner BEFORE INSERT OR UPDATE ON public."hubspot_sync_connections" FOR EACH ROW EXECUTE FUNCTION security.guard_content_owner('organization_id','team_id','');
CREATE TRIGGER isolation_030_stable_identity BEFORE UPDATE ON public."hubspot_sync_connections" FOR EACH ROW EXECUTE FUNCTION security.guard_stable_primary_key('id');
CREATE TRIGGER isolation_090_parent_serial BEFORE INSERT OR UPDATE OR DELETE ON public."hubspot_sync_connections" FOR EACH ROW EXECUTE FUNCTION security.serialize_parent_metadata('id,portal_id,connection_ref,organization_id,team_id,isolation_state');
CREATE INDEX "iso33_hubspot_sync_connections_owner_idx" ON public."hubspot_sync_connections"(organization_id,team_id) WHERE isolation_state='active';
ALTER TABLE public."hubspot_sync_links" ADD COLUMN organization_id uuid, ADD COLUMN team_id uuid;
ALTER TABLE public."hubspot_sync_links" ADD COLUMN isolation_state text NOT NULL DEFAULT 'sealed';
ALTER TABLE public."hubspot_sync_links" ADD CONSTRAINT "iso33_hubspot_sync_links_owner" CHECK(isolation_state IN ('active','sealed','quarantined') AND (isolation_state<>'active' OR (organization_id IS NOT NULL AND team_id IS NOT NULL)));
INSERT INTO security.quarantine_entries(table_name,row_locator,reason_code) SELECT 'hubspot_sync_links',jsonb_build_object('id',id),'PREISOLATION_CRM_CONTENT_UNADMITTED' FROM public."hubspot_sync_links";
REVOKE ALL ON public."hubspot_sync_links" FROM PUBLIC;
ALTER TABLE public."hubspot_sync_links" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."hubspot_sync_links" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."hubspot_sync_links" OWNER TO nessie_data_owner;
INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,model_name,model_class,org_column,team_column) VALUES('public','hubspot_sync_links','table','HubspotSyncLink','T','organization_id','team_id');
GRANT SELECT,INSERT,UPDATE,DELETE ON public."hubspot_sync_links" TO nessie_runtime;
CREATE TRIGGER isolation_000_owner BEFORE INSERT OR UPDATE ON public."hubspot_sync_links" FOR EACH ROW EXECUTE FUNCTION security.guard_content_owner('organization_id','team_id','');
CREATE TRIGGER isolation_030_stable_identity BEFORE UPDATE ON public."hubspot_sync_links" FOR EACH ROW EXECUTE FUNCTION security.guard_stable_primary_key('id');
CREATE TRIGGER isolation_090_parent_serial BEFORE INSERT OR UPDATE OR DELETE ON public."hubspot_sync_links" FOR EACH ROW EXECUTE FUNCTION security.serialize_parent_metadata('id,connection_id,organization_id,team_id,isolation_state');
CREATE INDEX "iso33_hubspot_sync_links_owner_idx" ON public."hubspot_sync_links"(organization_id,team_id) WHERE isolation_state='active';
ALTER TABLE public."hubspot_sync_runs" ADD COLUMN organization_id uuid, ADD COLUMN team_id uuid;
ALTER TABLE public."hubspot_sync_runs" ADD COLUMN isolation_state text NOT NULL DEFAULT 'sealed';
ALTER TABLE public."hubspot_sync_runs" ADD CONSTRAINT "iso33_hubspot_sync_runs_owner" CHECK(isolation_state IN ('active','sealed','quarantined') AND (isolation_state<>'active' OR (organization_id IS NOT NULL AND team_id IS NOT NULL)));
INSERT INTO security.quarantine_entries(table_name,row_locator,reason_code) SELECT 'hubspot_sync_runs',jsonb_build_object('id',id),'PREISOLATION_CRM_CONTENT_UNADMITTED' FROM public."hubspot_sync_runs";
REVOKE ALL ON public."hubspot_sync_runs" FROM PUBLIC;
ALTER TABLE public."hubspot_sync_runs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."hubspot_sync_runs" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."hubspot_sync_runs" OWNER TO nessie_data_owner;
INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,model_name,model_class,org_column,team_column) VALUES('public','hubspot_sync_runs','table','HubspotSyncRun','T','organization_id','team_id');
GRANT SELECT,INSERT,UPDATE,DELETE ON public."hubspot_sync_runs" TO nessie_runtime;
CREATE TRIGGER isolation_000_owner BEFORE INSERT OR UPDATE ON public."hubspot_sync_runs" FOR EACH ROW EXECUTE FUNCTION security.guard_content_owner('organization_id','team_id','');
CREATE TRIGGER isolation_030_stable_identity BEFORE UPDATE ON public."hubspot_sync_runs" FOR EACH ROW EXECUTE FUNCTION security.guard_stable_primary_key('id');
CREATE TRIGGER isolation_090_parent_serial BEFORE INSERT OR UPDATE OR DELETE ON public."hubspot_sync_runs" FOR EACH ROW EXECUTE FUNCTION security.serialize_parent_metadata('id,connection_id,requester_user_id,portal_id,state,organization_id,team_id,isolation_state');
CREATE INDEX "iso33_hubspot_sync_runs_owner_idx" ON public."hubspot_sync_runs"(organization_id,team_id) WHERE isolation_state='active';
ALTER TABLE public."hubspot_sync_items" ADD COLUMN organization_id uuid, ADD COLUMN team_id uuid;
ALTER TABLE public."hubspot_sync_items" ADD COLUMN isolation_state text NOT NULL DEFAULT 'sealed';
ALTER TABLE public."hubspot_sync_items" ADD CONSTRAINT "iso33_hubspot_sync_items_owner" CHECK(isolation_state IN ('active','sealed','quarantined') AND (isolation_state<>'active' OR (organization_id IS NOT NULL AND team_id IS NOT NULL)));
INSERT INTO security.quarantine_entries(table_name,row_locator,reason_code) SELECT 'hubspot_sync_items',jsonb_build_object('id',id),'PREISOLATION_CRM_CONTENT_UNADMITTED' FROM public."hubspot_sync_items";
REVOKE ALL ON public."hubspot_sync_items" FROM PUBLIC;
ALTER TABLE public."hubspot_sync_items" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."hubspot_sync_items" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."hubspot_sync_items" OWNER TO nessie_data_owner;
INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,model_name,model_class,org_column,team_column) VALUES('public','hubspot_sync_items','table','HubspotSyncItem','T','organization_id','team_id');
GRANT SELECT,INSERT,UPDATE,DELETE ON public."hubspot_sync_items" TO nessie_runtime;
CREATE TRIGGER isolation_000_owner BEFORE INSERT OR UPDATE ON public."hubspot_sync_items" FOR EACH ROW EXECUTE FUNCTION security.guard_content_owner('organization_id','team_id','');
CREATE TRIGGER isolation_030_stable_identity BEFORE UPDATE ON public."hubspot_sync_items" FOR EACH ROW EXECUTE FUNCTION security.guard_stable_primary_key('id');
CREATE TRIGGER isolation_090_parent_serial BEFORE INSERT OR UPDATE OR DELETE ON public."hubspot_sync_items" FOR EACH ROW EXECUTE FUNCTION security.serialize_parent_metadata('id,run_id,organization_id,team_id,isolation_state');
CREATE INDEX "iso33_hubspot_sync_items_owner_idx" ON public."hubspot_sync_items"(organization_id,team_id) WHERE isolation_state='active';
ALTER TABLE public."comms_customer_import_batches" ADD COLUMN isolation_state text NOT NULL DEFAULT 'sealed';
ALTER TABLE public."comms_customer_import_batches" ADD CONSTRAINT "iso33_comms_customer_import_batches_owner" CHECK(isolation_state IN ('active','sealed','quarantined') AND (isolation_state<>'active' OR (organization_id IS NOT NULL AND team_id IS NOT NULL)));
INSERT INTO security.quarantine_entries(table_name,row_locator,reason_code) SELECT 'comms_customer_import_batches',jsonb_build_object('id',id),'PREISOLATION_CRM_CONTENT_UNADMITTED' FROM public."comms_customer_import_batches";
REVOKE ALL ON public."comms_customer_import_batches" FROM PUBLIC;
ALTER TABLE public."comms_customer_import_batches" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."comms_customer_import_batches" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."comms_customer_import_batches" OWNER TO nessie_data_owner;
INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,model_name,model_class,org_column,team_column) VALUES('public','comms_customer_import_batches','table','CommsCustomerImportBatch','T','organization_id','team_id');
GRANT SELECT,INSERT,UPDATE,DELETE ON public."comms_customer_import_batches" TO nessie_runtime;
CREATE TRIGGER isolation_000_owner BEFORE INSERT OR UPDATE ON public."comms_customer_import_batches" FOR EACH ROW EXECUTE FUNCTION security.guard_content_owner('organization_id','team_id','');
CREATE TRIGGER isolation_030_stable_identity BEFORE UPDATE ON public."comms_customer_import_batches" FOR EACH ROW EXECUTE FUNCTION security.guard_stable_primary_key('id');
CREATE TRIGGER isolation_090_parent_serial BEFORE INSERT OR UPDATE OR DELETE ON public."comms_customer_import_batches" FOR EACH ROW EXECUTE FUNCTION security.serialize_parent_metadata('id,owner_subject,authority_id,authority_updated_at,provider,source_page_id,source_version_id,source_attachment_id,source_attachment_fingerprint,organization_id,team_id,isolation_state');
CREATE INDEX "iso33_comms_customer_import_batches_owner_idx" ON public."comms_customer_import_batches"(organization_id,team_id) WHERE isolation_state='active';
ALTER TABLE public."comms_customer_import_rows" ADD COLUMN organization_id uuid, ADD COLUMN team_id uuid;
ALTER TABLE public."comms_customer_import_rows" ADD COLUMN isolation_state text NOT NULL DEFAULT 'sealed';
ALTER TABLE public."comms_customer_import_rows" ADD CONSTRAINT "iso33_comms_customer_import_rows_owner" CHECK(isolation_state IN ('active','sealed','quarantined') AND (isolation_state<>'active' OR (organization_id IS NOT NULL AND team_id IS NOT NULL)));
INSERT INTO security.quarantine_entries(table_name,row_locator,reason_code) SELECT 'comms_customer_import_rows',jsonb_build_object('id',id),'PREISOLATION_CRM_CONTENT_UNADMITTED' FROM public."comms_customer_import_rows";
REVOKE ALL ON public."comms_customer_import_rows" FROM PUBLIC;
ALTER TABLE public."comms_customer_import_rows" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."comms_customer_import_rows" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."comms_customer_import_rows" OWNER TO nessie_data_owner;
INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,model_name,model_class,org_column,team_column) VALUES('public','comms_customer_import_rows','table','CommsCustomerImportRow','T','organization_id','team_id');
GRANT SELECT,INSERT,UPDATE,DELETE ON public."comms_customer_import_rows" TO nessie_runtime;
CREATE TRIGGER isolation_000_owner BEFORE INSERT OR UPDATE ON public."comms_customer_import_rows" FOR EACH ROW EXECUTE FUNCTION security.guard_content_owner('organization_id','team_id','');
CREATE TRIGGER isolation_030_stable_identity BEFORE UPDATE ON public."comms_customer_import_rows" FOR EACH ROW EXECUTE FUNCTION security.guard_stable_primary_key('id');
CREATE TRIGGER isolation_090_parent_serial BEFORE INSERT OR UPDATE OR DELETE ON public."comms_customer_import_rows" FOR EACH ROW EXECUTE FUNCTION security.serialize_parent_metadata('id,batch_id,organization_id,team_id,isolation_state');
CREATE INDEX "iso33_comms_customer_import_rows_owner_idx" ON public."comms_customer_import_rows"(organization_id,team_id) WHERE isolation_state='active';
ALTER TABLE public.comms_customer_import_batches ADD COLUMN source_page_id uuid, ADD COLUMN source_version_id uuid;
ALTER TABLE public.agent_local_inference_bindings ADD COLUMN prepared_editor_session_id uuid, ADD COLUMN prepared_editor_scope_generation bigint;
ALTER TABLE public.agent_local_inference_bindings ADD CONSTRAINT iso33_prepared_editor_pair CHECK((prepared_editor_session_id IS NULL)=(prepared_editor_scope_generation IS NULL) AND (prepared_editor_scope_generation IS NULL OR prepared_editor_scope_generation>=0) AND (isolation_state<>'active' OR status NOT IN ('consented_pending_activation','active') OR (prepared_editor_user_id IS NOT NULL AND prepared_editor_session_id IS NOT NULL AND prepared_editor_scope_generation IS NOT NULL)));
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

CREATE TRIGGER isolation_015_document_source BEFORE INSERT OR UPDATE ON public.comms_customer_import_batches FOR EACH ROW EXECUTE FUNCTION security.normalize_customer_import_source();
CREATE FUNCTION security.valid_hubspot_sync_connections_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $refs$ SELECT (EXISTS(SELECT 1 FROM public.teams t WHERE t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)) AND (EXISTS(SELECT 1 FROM public."mcp_oauth_secret" t WHERE t."ref"::text=r->>'connection_ref' AND t.organization_id::text=r->>'organization_id' AND t.team_id::text=r->>'team_id' AND t.isolation_state='active')) $refs$;
ALTER FUNCTION security.valid_hubspot_sync_connections_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_hubspot_sync_connections_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_hubspot_sync_connections_references() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,security AS $final$
DECLARE r jsonb;
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 SELECT jsonb_build_object('id',x."id",'portal_id',x."portal_id",'connection_ref',x."connection_ref",'organization_id',x."organization_id",'team_id',x."team_id",'isolation_state',x."isolation_state") INTO r FROM public."hubspot_sync_connections" x WHERE x.id=NEW.id;
 IF r IS NULL OR r->>'isolation_state'<>'active' THEN RETURN NEW; END IF;
 IF NOT security.valid_hubspot_sync_connections_references(r) THEN RAISE EXCEPTION 'Scoped CRM references refused' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $final$;
ALTER FUNCTION security.enforce_hubspot_sync_connections_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_hubspot_sync_connections_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_110_references AFTER INSERT OR UPDATE ON public."hubspot_sync_connections" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_hubspot_sync_connections_references();
CREATE POLICY exact_team_select ON public."hubspot_sync_connections" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND organization_id=(SELECT (security.verified_scope()->>'organizationId')::uuid) AND team_id=(SELECT (security.verified_scope()->>'teamId')::uuid) AND (SELECT security.verified_scope()->>'principalKind')='user' AND (SELECT security.verified_scope()->>'authorityKind')='human_session' AND security.scope_row_permitted('hubspot_sync_connections',to_jsonb("hubspot_sync_connections"),'select'));
CREATE POLICY exact_team_insert ON public."hubspot_sync_connections" FOR INSERT TO nessie_runtime WITH CHECK(isolation_state='active' AND organization_id=(SELECT (security.verified_scope()->>'organizationId')::uuid) AND team_id=(SELECT (security.verified_scope()->>'teamId')::uuid) AND (SELECT security.verified_scope()->>'principalKind')='user' AND (SELECT security.verified_scope()->>'authorityKind')='human_session' AND security.scope_row_permitted('hubspot_sync_connections',to_jsonb("hubspot_sync_connections"),'insert'));
CREATE POLICY exact_team_update ON public."hubspot_sync_connections" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND organization_id=(SELECT (security.verified_scope()->>'organizationId')::uuid) AND team_id=(SELECT (security.verified_scope()->>'teamId')::uuid) AND (SELECT security.verified_scope()->>'principalKind')='user' AND (SELECT security.verified_scope()->>'authorityKind')='human_session' AND security.scope_row_permitted('hubspot_sync_connections',to_jsonb("hubspot_sync_connections"),'update')) WITH CHECK(isolation_state='active' AND organization_id=(SELECT (security.verified_scope()->>'organizationId')::uuid) AND team_id=(SELECT (security.verified_scope()->>'teamId')::uuid) AND (SELECT security.verified_scope()->>'principalKind')='user' AND (SELECT security.verified_scope()->>'authorityKind')='human_session' AND security.scope_row_permitted('hubspot_sync_connections',to_jsonb("hubspot_sync_connections"),'update'));
CREATE POLICY exact_team_delete ON public."hubspot_sync_connections" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND organization_id=(SELECT (security.verified_scope()->>'organizationId')::uuid) AND team_id=(SELECT (security.verified_scope()->>'teamId')::uuid) AND (SELECT security.verified_scope()->>'principalKind')='user' AND (SELECT security.verified_scope()->>'authorityKind')='human_session' AND security.scope_row_permitted('hubspot_sync_connections',to_jsonb("hubspot_sync_connections"),'delete'));
CREATE FUNCTION security.valid_hubspot_sync_links_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $refs$ SELECT (EXISTS(SELECT 1 FROM public.teams t WHERE t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)) AND (EXISTS(SELECT 1 FROM public."hubspot_sync_connections" t WHERE t."id"::text=r->>'connection_id' AND t.organization_id::text=r->>'organization_id' AND t.team_id::text=r->>'team_id' AND t.isolation_state='active')) $refs$;
ALTER FUNCTION security.valid_hubspot_sync_links_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_hubspot_sync_links_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_hubspot_sync_links_references() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,security AS $final$
DECLARE r jsonb;
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 SELECT jsonb_build_object('id',x."id",'connection_id',x."connection_id",'organization_id',x."organization_id",'team_id',x."team_id",'isolation_state',x."isolation_state") INTO r FROM public."hubspot_sync_links" x WHERE x.id=NEW.id;
 IF r IS NULL OR r->>'isolation_state'<>'active' THEN RETURN NEW; END IF;
 IF NOT security.valid_hubspot_sync_links_references(r) THEN RAISE EXCEPTION 'Scoped CRM references refused' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $final$;
ALTER FUNCTION security.enforce_hubspot_sync_links_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_hubspot_sync_links_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_110_references AFTER INSERT OR UPDATE ON public."hubspot_sync_links" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_hubspot_sync_links_references();
CREATE POLICY exact_team_select ON public."hubspot_sync_links" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND organization_id=(SELECT (security.verified_scope()->>'organizationId')::uuid) AND team_id=(SELECT (security.verified_scope()->>'teamId')::uuid) AND (SELECT security.verified_scope()->>'principalKind')='user' AND (SELECT security.verified_scope()->>'authorityKind')='human_session' AND security.scope_row_permitted('hubspot_sync_links',to_jsonb("hubspot_sync_links"),'select'));
CREATE POLICY exact_team_insert ON public."hubspot_sync_links" FOR INSERT TO nessie_runtime WITH CHECK(isolation_state='active' AND organization_id=(SELECT (security.verified_scope()->>'organizationId')::uuid) AND team_id=(SELECT (security.verified_scope()->>'teamId')::uuid) AND (SELECT security.verified_scope()->>'principalKind')='user' AND (SELECT security.verified_scope()->>'authorityKind')='human_session' AND security.scope_row_permitted('hubspot_sync_links',to_jsonb("hubspot_sync_links"),'insert'));
CREATE POLICY exact_team_update ON public."hubspot_sync_links" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND organization_id=(SELECT (security.verified_scope()->>'organizationId')::uuid) AND team_id=(SELECT (security.verified_scope()->>'teamId')::uuid) AND (SELECT security.verified_scope()->>'principalKind')='user' AND (SELECT security.verified_scope()->>'authorityKind')='human_session' AND security.scope_row_permitted('hubspot_sync_links',to_jsonb("hubspot_sync_links"),'update')) WITH CHECK(isolation_state='active' AND organization_id=(SELECT (security.verified_scope()->>'organizationId')::uuid) AND team_id=(SELECT (security.verified_scope()->>'teamId')::uuid) AND (SELECT security.verified_scope()->>'principalKind')='user' AND (SELECT security.verified_scope()->>'authorityKind')='human_session' AND security.scope_row_permitted('hubspot_sync_links',to_jsonb("hubspot_sync_links"),'update'));
CREATE POLICY exact_team_delete ON public."hubspot_sync_links" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND organization_id=(SELECT (security.verified_scope()->>'organizationId')::uuid) AND team_id=(SELECT (security.verified_scope()->>'teamId')::uuid) AND (SELECT security.verified_scope()->>'principalKind')='user' AND (SELECT security.verified_scope()->>'authorityKind')='human_session' AND security.scope_row_permitted('hubspot_sync_links',to_jsonb("hubspot_sync_links"),'delete'));
CREATE FUNCTION security.valid_hubspot_sync_runs_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $refs$ SELECT (EXISTS(SELECT 1 FROM public.teams t WHERE t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)) AND (EXISTS(SELECT 1 FROM public."hubspot_sync_connections" t WHERE t."id"::text=r->>'connection_id' AND t.organization_id::text=r->>'organization_id' AND t.team_id::text=r->>'team_id' AND t.isolation_state='active')) AND (EXISTS(SELECT 1 FROM public.users u WHERE u.id::text=r->>'requester_user_id')) AND ((r->>'state' IN ('completed','stopped','failed') OR EXISTS(SELECT 1 FROM public.hubspot_sync_connections c WHERE c.id::text=r->>'connection_id' AND c.portal_id=r->>'portal_id' AND c.organization_id::text=r->>'organization_id' AND c.team_id::text=r->>'team_id' AND c.isolation_state='active'))) $refs$;
ALTER FUNCTION security.valid_hubspot_sync_runs_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_hubspot_sync_runs_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_hubspot_sync_runs_references() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,security AS $final$
DECLARE r jsonb;
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 SELECT jsonb_build_object('id',x."id",'connection_id',x."connection_id",'requester_user_id',x."requester_user_id",'portal_id',x."portal_id",'state',x."state",'organization_id',x."organization_id",'team_id',x."team_id",'isolation_state',x."isolation_state") INTO r FROM public."hubspot_sync_runs" x WHERE x.id=NEW.id;
 IF r IS NULL OR r->>'isolation_state'<>'active' THEN RETURN NEW; END IF;
 IF NOT security.valid_hubspot_sync_runs_references(r) THEN RAISE EXCEPTION 'Scoped CRM references refused' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $final$;
ALTER FUNCTION security.enforce_hubspot_sync_runs_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_hubspot_sync_runs_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_110_references AFTER INSERT OR UPDATE ON public."hubspot_sync_runs" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_hubspot_sync_runs_references();
CREATE POLICY exact_team_select ON public."hubspot_sync_runs" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND organization_id=(SELECT (security.verified_scope()->>'organizationId')::uuid) AND team_id=(SELECT (security.verified_scope()->>'teamId')::uuid) AND (SELECT security.verified_scope()->>'principalKind')='user' AND (SELECT security.verified_scope()->>'authorityKind')='human_session' AND security.scope_row_permitted('hubspot_sync_runs',to_jsonb("hubspot_sync_runs"),'select'));
CREATE POLICY exact_team_insert ON public."hubspot_sync_runs" FOR INSERT TO nessie_runtime WITH CHECK(isolation_state='active' AND organization_id=(SELECT (security.verified_scope()->>'organizationId')::uuid) AND team_id=(SELECT (security.verified_scope()->>'teamId')::uuid) AND (SELECT security.verified_scope()->>'principalKind')='user' AND (SELECT security.verified_scope()->>'authorityKind')='human_session' AND security.scope_row_permitted('hubspot_sync_runs',to_jsonb("hubspot_sync_runs"),'insert'));
CREATE POLICY exact_team_update ON public."hubspot_sync_runs" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND organization_id=(SELECT (security.verified_scope()->>'organizationId')::uuid) AND team_id=(SELECT (security.verified_scope()->>'teamId')::uuid) AND (SELECT security.verified_scope()->>'principalKind')='user' AND (SELECT security.verified_scope()->>'authorityKind')='human_session' AND security.scope_row_permitted('hubspot_sync_runs',to_jsonb("hubspot_sync_runs"),'update')) WITH CHECK(isolation_state='active' AND organization_id=(SELECT (security.verified_scope()->>'organizationId')::uuid) AND team_id=(SELECT (security.verified_scope()->>'teamId')::uuid) AND (SELECT security.verified_scope()->>'principalKind')='user' AND (SELECT security.verified_scope()->>'authorityKind')='human_session' AND security.scope_row_permitted('hubspot_sync_runs',to_jsonb("hubspot_sync_runs"),'update'));
CREATE POLICY exact_team_delete ON public."hubspot_sync_runs" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND organization_id=(SELECT (security.verified_scope()->>'organizationId')::uuid) AND team_id=(SELECT (security.verified_scope()->>'teamId')::uuid) AND (SELECT security.verified_scope()->>'principalKind')='user' AND (SELECT security.verified_scope()->>'authorityKind')='human_session' AND security.scope_row_permitted('hubspot_sync_runs',to_jsonb("hubspot_sync_runs"),'delete'));
CREATE FUNCTION security.valid_hubspot_sync_items_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $refs$ SELECT (EXISTS(SELECT 1 FROM public.teams t WHERE t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)) AND (EXISTS(SELECT 1 FROM public."hubspot_sync_runs" t WHERE t."id"::text=r->>'run_id' AND t.organization_id::text=r->>'organization_id' AND t.team_id::text=r->>'team_id' AND t.isolation_state='active')) $refs$;
ALTER FUNCTION security.valid_hubspot_sync_items_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_hubspot_sync_items_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_hubspot_sync_items_references() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,security AS $final$
DECLARE r jsonb;
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 SELECT jsonb_build_object('id',x."id",'run_id',x."run_id",'organization_id',x."organization_id",'team_id',x."team_id",'isolation_state',x."isolation_state") INTO r FROM public."hubspot_sync_items" x WHERE x.id=NEW.id;
 IF r IS NULL OR r->>'isolation_state'<>'active' THEN RETURN NEW; END IF;
 IF NOT security.valid_hubspot_sync_items_references(r) THEN RAISE EXCEPTION 'Scoped CRM references refused' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $final$;
ALTER FUNCTION security.enforce_hubspot_sync_items_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_hubspot_sync_items_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_110_references AFTER INSERT OR UPDATE ON public."hubspot_sync_items" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_hubspot_sync_items_references();
CREATE POLICY exact_team_select ON public."hubspot_sync_items" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND organization_id=(SELECT (security.verified_scope()->>'organizationId')::uuid) AND team_id=(SELECT (security.verified_scope()->>'teamId')::uuid) AND (SELECT security.verified_scope()->>'principalKind')='user' AND (SELECT security.verified_scope()->>'authorityKind')='human_session' AND security.scope_row_permitted('hubspot_sync_items',to_jsonb("hubspot_sync_items"),'select'));
CREATE POLICY exact_team_insert ON public."hubspot_sync_items" FOR INSERT TO nessie_runtime WITH CHECK(isolation_state='active' AND organization_id=(SELECT (security.verified_scope()->>'organizationId')::uuid) AND team_id=(SELECT (security.verified_scope()->>'teamId')::uuid) AND (SELECT security.verified_scope()->>'principalKind')='user' AND (SELECT security.verified_scope()->>'authorityKind')='human_session' AND security.scope_row_permitted('hubspot_sync_items',to_jsonb("hubspot_sync_items"),'insert'));
CREATE POLICY exact_team_update ON public."hubspot_sync_items" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND organization_id=(SELECT (security.verified_scope()->>'organizationId')::uuid) AND team_id=(SELECT (security.verified_scope()->>'teamId')::uuid) AND (SELECT security.verified_scope()->>'principalKind')='user' AND (SELECT security.verified_scope()->>'authorityKind')='human_session' AND security.scope_row_permitted('hubspot_sync_items',to_jsonb("hubspot_sync_items"),'update')) WITH CHECK(isolation_state='active' AND organization_id=(SELECT (security.verified_scope()->>'organizationId')::uuid) AND team_id=(SELECT (security.verified_scope()->>'teamId')::uuid) AND (SELECT security.verified_scope()->>'principalKind')='user' AND (SELECT security.verified_scope()->>'authorityKind')='human_session' AND security.scope_row_permitted('hubspot_sync_items',to_jsonb("hubspot_sync_items"),'update'));
CREATE POLICY exact_team_delete ON public."hubspot_sync_items" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND organization_id=(SELECT (security.verified_scope()->>'organizationId')::uuid) AND team_id=(SELECT (security.verified_scope()->>'teamId')::uuid) AND (SELECT security.verified_scope()->>'principalKind')='user' AND (SELECT security.verified_scope()->>'authorityKind')='human_session' AND security.scope_row_permitted('hubspot_sync_items',to_jsonb("hubspot_sync_items"),'delete'));
CREATE FUNCTION security.valid_comms_customer_import_batches_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $refs$ SELECT (EXISTS(SELECT 1 FROM public.teams t WHERE t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)) AND (EXISTS(SELECT 1 FROM public."comms_crm_authorities" t WHERE t."id"::text=r->>'authority_id' AND t.organization_id::text=r->>'organization_id' AND t.team_id::text=r->>'team_id' AND t.isolation_state='active')) AND ((r->>'source_page_id' IS NULL OR EXISTS(SELECT 1 FROM public."knowledge_pages" t WHERE t."id"::text=r->>'source_page_id' AND t.organization_id::text=r->>'organization_id' AND t.team_id::text=r->>'team_id' AND t.isolation_state='active'))) AND ((r->>'source_version_id' IS NULL OR EXISTS(SELECT 1 FROM public."knowledge_page_versions" t WHERE t."id"::text=r->>'source_version_id' AND t.organization_id::text=r->>'organization_id' AND t.team_id::text=r->>'team_id' AND t.isolation_state='active'))) AND ((r->>'source_attachment_id' IS NULL OR EXISTS(SELECT 1 FROM public."attachments" t WHERE t."id"::text=r->>'source_attachment_id' AND t.organization_id::text=r->>'organization_id' AND t.team_id::text=r->>'team_id' AND t.isolation_state='active'))) AND (EXISTS(SELECT 1 FROM public.users u WHERE u.id::text=r->>'owner_subject')) AND (((r->>'source_page_id' IS NULL AND r->>'source_version_id' IS NULL AND r->>'source_attachment_id' IS NULL AND r->>'source_attachment_fingerprint' IS NULL) OR EXISTS(SELECT 1 FROM public.knowledge_page_versions v WHERE v.id::text=r->>'source_version_id' AND v.page_id::text=r->>'source_page_id' AND v.attachment_id::text=r->>'source_attachment_id' AND v.organization_id::text=r->>'organization_id' AND v.team_id::text=r->>'team_id' AND v.isolation_state='active'))) $refs$;
ALTER FUNCTION security.valid_comms_customer_import_batches_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_comms_customer_import_batches_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_comms_customer_import_batches_references() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,security AS $final$
DECLARE r jsonb;
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 SELECT jsonb_build_object('id',x."id",'owner_subject',x."owner_subject",'authority_id',x."authority_id",'authority_updated_at',x."authority_updated_at",'provider',x."provider",'source_page_id',x."source_page_id",'source_version_id',x."source_version_id",'source_attachment_id',x."source_attachment_id",'source_attachment_fingerprint',x."source_attachment_fingerprint",'organization_id',x."organization_id",'team_id',x."team_id",'isolation_state',x."isolation_state") INTO r FROM public."comms_customer_import_batches" x WHERE x.id=NEW.id;
 IF r IS NULL OR r->>'isolation_state'<>'active' THEN RETURN NEW; END IF;
 IF NOT security.valid_comms_customer_import_batches_references(r) THEN RAISE EXCEPTION 'Scoped CRM references refused' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $final$;
ALTER FUNCTION security.enforce_comms_customer_import_batches_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_comms_customer_import_batches_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_110_references AFTER INSERT OR UPDATE ON public."comms_customer_import_batches" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_comms_customer_import_batches_references();
CREATE POLICY exact_team_select ON public."comms_customer_import_batches" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND organization_id=(SELECT (security.verified_scope()->>'organizationId')::uuid) AND team_id=(SELECT (security.verified_scope()->>'teamId')::uuid) AND owner_subject=(SELECT security.verified_scope()->>'principalId') AND security.customer_import_pins_visible(organization_id,team_id,authority_id,authority_updated_at,provider::text,source_page_id,source_version_id,source_attachment_id,source_attachment_fingerprint) AND security.scope_row_permitted('comms_customer_import_batches',to_jsonb("comms_customer_import_batches"),'select'));
CREATE POLICY exact_team_insert ON public."comms_customer_import_batches" FOR INSERT TO nessie_runtime WITH CHECK(isolation_state='active' AND organization_id=(SELECT (security.verified_scope()->>'organizationId')::uuid) AND team_id=(SELECT (security.verified_scope()->>'teamId')::uuid) AND owner_subject=(SELECT security.verified_scope()->>'principalId') AND security.customer_import_pins_visible(organization_id,team_id,authority_id,authority_updated_at,provider::text,source_page_id,source_version_id,source_attachment_id,source_attachment_fingerprint) AND security.scope_row_permitted('comms_customer_import_batches',to_jsonb("comms_customer_import_batches"),'insert'));
CREATE POLICY exact_team_update ON public."comms_customer_import_batches" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND organization_id=(SELECT (security.verified_scope()->>'organizationId')::uuid) AND team_id=(SELECT (security.verified_scope()->>'teamId')::uuid) AND owner_subject=(SELECT security.verified_scope()->>'principalId') AND security.customer_import_pins_visible(organization_id,team_id,authority_id,authority_updated_at,provider::text,source_page_id,source_version_id,source_attachment_id,source_attachment_fingerprint) AND security.scope_row_permitted('comms_customer_import_batches',to_jsonb("comms_customer_import_batches"),'update')) WITH CHECK(isolation_state='active' AND organization_id=(SELECT (security.verified_scope()->>'organizationId')::uuid) AND team_id=(SELECT (security.verified_scope()->>'teamId')::uuid) AND owner_subject=(SELECT security.verified_scope()->>'principalId') AND security.customer_import_pins_visible(organization_id,team_id,authority_id,authority_updated_at,provider::text,source_page_id,source_version_id,source_attachment_id,source_attachment_fingerprint) AND security.scope_row_permitted('comms_customer_import_batches',to_jsonb("comms_customer_import_batches"),'update'));
CREATE POLICY exact_team_delete ON public."comms_customer_import_batches" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND organization_id=(SELECT (security.verified_scope()->>'organizationId')::uuid) AND team_id=(SELECT (security.verified_scope()->>'teamId')::uuid) AND owner_subject=(SELECT security.verified_scope()->>'principalId') AND security.customer_import_pins_visible(organization_id,team_id,authority_id,authority_updated_at,provider::text,source_page_id,source_version_id,source_attachment_id,source_attachment_fingerprint) AND security.scope_row_permitted('comms_customer_import_batches',to_jsonb("comms_customer_import_batches"),'delete'));
CREATE FUNCTION security.valid_comms_customer_import_rows_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $refs$ SELECT (EXISTS(SELECT 1 FROM public.teams t WHERE t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)) AND (EXISTS(SELECT 1 FROM public."comms_customer_import_batches" t WHERE t."id"::text=r->>'batch_id' AND t.organization_id::text=r->>'organization_id' AND t.team_id::text=r->>'team_id' AND t.isolation_state='active')) $refs$;
ALTER FUNCTION security.valid_comms_customer_import_rows_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_comms_customer_import_rows_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_comms_customer_import_rows_references() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,security AS $final$
DECLARE r jsonb;
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 SELECT jsonb_build_object('id',x."id",'batch_id',x."batch_id",'organization_id',x."organization_id",'team_id',x."team_id",'isolation_state',x."isolation_state") INTO r FROM public."comms_customer_import_rows" x WHERE x.id=NEW.id;
 IF r IS NULL OR r->>'isolation_state'<>'active' THEN RETURN NEW; END IF;
 IF NOT security.valid_comms_customer_import_rows_references(r) THEN RAISE EXCEPTION 'Scoped CRM references refused' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $final$;
ALTER FUNCTION security.enforce_comms_customer_import_rows_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_comms_customer_import_rows_references() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_110_references AFTER INSERT OR UPDATE ON public."comms_customer_import_rows" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_comms_customer_import_rows_references();
CREATE POLICY exact_team_select ON public."comms_customer_import_rows" FOR SELECT TO nessie_runtime USING(isolation_state='active' AND organization_id=(SELECT (security.verified_scope()->>'organizationId')::uuid) AND team_id=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.customer_import_row_visible(batch_id) AND security.scope_row_permitted('comms_customer_import_rows',to_jsonb("comms_customer_import_rows"),'select'));
CREATE POLICY exact_team_insert ON public."comms_customer_import_rows" FOR INSERT TO nessie_runtime WITH CHECK(isolation_state='active' AND organization_id=(SELECT (security.verified_scope()->>'organizationId')::uuid) AND team_id=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.customer_import_row_visible(batch_id) AND security.scope_row_permitted('comms_customer_import_rows',to_jsonb("comms_customer_import_rows"),'insert'));
CREATE POLICY exact_team_update ON public."comms_customer_import_rows" FOR UPDATE TO nessie_runtime USING(isolation_state='active' AND organization_id=(SELECT (security.verified_scope()->>'organizationId')::uuid) AND team_id=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.customer_import_row_visible(batch_id) AND security.scope_row_permitted('comms_customer_import_rows',to_jsonb("comms_customer_import_rows"),'update')) WITH CHECK(isolation_state='active' AND organization_id=(SELECT (security.verified_scope()->>'organizationId')::uuid) AND team_id=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.customer_import_row_visible(batch_id) AND security.scope_row_permitted('comms_customer_import_rows',to_jsonb("comms_customer_import_rows"),'update'));
CREATE POLICY exact_team_delete ON public."comms_customer_import_rows" FOR DELETE TO nessie_runtime USING(isolation_state='active' AND organization_id=(SELECT (security.verified_scope()->>'organizationId')::uuid) AND team_id=(SELECT (security.verified_scope()->>'teamId')::uuid) AND security.customer_import_row_visible(batch_id) AND security.scope_row_permitted('comms_customer_import_rows',to_jsonb("comms_customer_import_rows"),'delete'));
CREATE FUNCTION security.crm33_recheck_knowledge_page_versions() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,security AS $reverse$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN
  IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
 END IF;
 IF EXISTS(SELECT 1 FROM public."comms_customer_import_batches" x WHERE x.source_version_id=OLD.id AND x.isolation_state='active'
  AND NOT security.valid_comms_customer_import_batches_references(jsonb_build_object('id',x."id",'owner_subject',x."owner_subject",'authority_id',x."authority_id",'authority_updated_at',x."authority_updated_at",'provider',x."provider",'source_page_id',x."source_page_id",'source_version_id',x."source_version_id",'source_attachment_id',x."source_attachment_id",'source_attachment_fingerprint',x."source_attachment_fingerprint",'organization_id',x."organization_id",'team_id',x."team_id",'isolation_state',x."isolation_state"))) THEN
  RAISE EXCEPTION 'Current CRM source lineage refused' USING ERRCODE='23514';
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
END $reverse$;
ALTER FUNCTION security.crm33_recheck_knowledge_page_versions() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.crm33_recheck_knowledge_page_versions() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_115_crm_dependents AFTER UPDATE OR DELETE ON public."knowledge_page_versions" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.crm33_recheck_knowledge_page_versions();
CREATE FUNCTION security.crm33_recheck_hubspot_sync_connections() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,security AS $reverse$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN
  IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
 END IF;
 IF EXISTS(SELECT 1 FROM public."hubspot_sync_runs" x WHERE x.connection_id=OLD.id AND x.isolation_state='active'
  AND NOT security.valid_hubspot_sync_runs_references(jsonb_build_object('id',x."id",'connection_id',x."connection_id",'requester_user_id',x."requester_user_id",'portal_id',x."portal_id",'state',x."state",'organization_id',x."organization_id",'team_id',x."team_id",'isolation_state',x."isolation_state"))) THEN
  RAISE EXCEPTION 'Current CRM source lineage refused' USING ERRCODE='23514';
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
END $reverse$;
ALTER FUNCTION security.crm33_recheck_hubspot_sync_connections() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.crm33_recheck_hubspot_sync_connections() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_115_crm_dependents AFTER UPDATE OR DELETE ON public."hubspot_sync_connections" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.crm33_recheck_hubspot_sync_connections();
DROP INDEX public."hubspot_sync_connections_organization_id_team_id_key";
CREATE UNIQUE INDEX "hubspot_sync_connections_organization_id_team_id_key" ON public."hubspot_sync_connections"("organization_id","team_id") WHERE isolation_state='active' AND (true);
DROP INDEX public."hubspot_sync_links_connection_id_object_group_hubspot_id_key";
CREATE UNIQUE INDEX "hubspot_sync_links_connection_id_object_group_hubspot_id_key" ON public."hubspot_sync_links"("connection_id","object_group","hubspot_id") WHERE isolation_state='active' AND (true);
DROP INDEX public."hubspot_sync_links_connection_id_object_group_deepcrm_id_key";
CREATE UNIQUE INDEX "hubspot_sync_links_connection_id_object_group_deepcrm_id_key" ON public."hubspot_sync_links"("connection_id","object_group","deepcrm_id") WHERE isolation_state='active' AND (true);
DROP INDEX public."hubspot_sync_runs_one_active";
CREATE UNIQUE INDEX "hubspot_sync_runs_one_active" ON public."hubspot_sync_runs"("connection_id") WHERE isolation_state='active' AND (state NOT IN ('completed','stopped','failed'));
DROP INDEX public."hubspot_sync_items_run_id_object_group_source_side_source_id_key";
CREATE UNIQUE INDEX "hubspot_sync_items_run_id_object_group_source_side_source_id_key" ON public."hubspot_sync_items"("run_id","object_group","source_side","source_id") WHERE isolation_state='active' AND (true);
DROP INDEX public."comms_customer_import_rows_batch_id_ordinal_key";
CREATE UNIQUE INDEX "comms_customer_import_rows_batch_id_ordinal_key" ON public."comms_customer_import_rows"("batch_id","ordinal") WHERE isolation_state='active' AND (true);
DO $old$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c WHERE c.contype='f' AND c.conrelid='public.hubspot_sync_connections'::regclass LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','hubspot_sync_connections',item.conname);
  definition := regexp_replace(definition,' ON (DELETE|UPDATE) (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
   'hubspot_sync_connections',item.conname,definition);
 END LOOP;
END $old$;
ALTER TABLE public."hubspot_sync_connections" ADD CONSTRAINT "iso33_hubspot_sync_connections_real_team" FOREIGN KEY(team_id,organization_id) REFERENCES public.teams(id,organization_id) ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $old$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c WHERE c.contype='f' AND c.conrelid='public.hubspot_sync_links'::regclass LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','hubspot_sync_links',item.conname);
  definition := regexp_replace(definition,' ON (DELETE|UPDATE) (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
   'hubspot_sync_links',item.conname,definition);
 END LOOP;
END $old$;
ALTER TABLE public."hubspot_sync_links" ADD CONSTRAINT "iso33_hubspot_sync_links_real_team" FOREIGN KEY(team_id,organization_id) REFERENCES public.teams(id,organization_id) ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $old$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c WHERE c.contype='f' AND c.conrelid='public.hubspot_sync_runs'::regclass LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','hubspot_sync_runs',item.conname);
  definition := regexp_replace(definition,' ON (DELETE|UPDATE) (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
   'hubspot_sync_runs',item.conname,definition);
 END LOOP;
END $old$;
ALTER TABLE public."hubspot_sync_runs" ADD CONSTRAINT "iso33_hubspot_sync_runs_real_team" FOREIGN KEY(team_id,organization_id) REFERENCES public.teams(id,organization_id) ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $old$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c WHERE c.contype='f' AND c.conrelid='public.hubspot_sync_items'::regclass LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','hubspot_sync_items',item.conname);
  definition := regexp_replace(definition,' ON (DELETE|UPDATE) (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
   'hubspot_sync_items',item.conname,definition);
 END LOOP;
END $old$;
ALTER TABLE public."hubspot_sync_items" ADD CONSTRAINT "iso33_hubspot_sync_items_real_team" FOREIGN KEY(team_id,organization_id) REFERENCES public.teams(id,organization_id) ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $old$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c WHERE c.contype='f' AND c.conrelid='public.comms_customer_import_batches'::regclass LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','comms_customer_import_batches',item.conname);
  definition := regexp_replace(definition,' ON (DELETE|UPDATE) (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
   'comms_customer_import_batches',item.conname,definition);
 END LOOP;
END $old$;
ALTER TABLE public."comms_customer_import_batches" ADD CONSTRAINT "iso33_comms_customer_import_batches_real_team" FOREIGN KEY(team_id,organization_id) REFERENCES public.teams(id,organization_id) ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
DO $old$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c WHERE c.contype='f' AND c.conrelid='public.comms_customer_import_rows'::regclass LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','comms_customer_import_rows',item.conname);
  definition := regexp_replace(definition,' ON (DELETE|UPDATE) (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
   'comms_customer_import_rows',item.conname,definition);
 END LOOP;
END $old$;
ALTER TABLE public."comms_customer_import_rows" ADD CONSTRAINT "iso33_comms_customer_import_rows_real_team" FOREIGN KEY(team_id,organization_id) REFERENCES public.teams(id,organization_id) ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
CREATE UNIQUE INDEX "iso33_hubspot_sync_connections_ref" ON public."hubspot_sync_connections"("id","organization_id","team_id","isolation_state");
CREATE UNIQUE INDEX "iso33_hubspot_sync_runs_ref" ON public."hubspot_sync_runs"("id","organization_id","team_id","isolation_state");
CREATE UNIQUE INDEX "iso33_comms_customer_import_batches_ref" ON public."comms_customer_import_batches"("id","organization_id","team_id","isolation_state");
CREATE UNIQUE INDEX "iso33_mcp_oauth_secret_ref" ON public."mcp_oauth_secret"("ref","organization_id","team_id","isolation_state");
ALTER TABLE public."hubspot_sync_connections" ADD CONSTRAINT "iso33_fk_ed34ef51bd0db02b6d70" FOREIGN KEY("connection_ref","organization_id","team_id","isolation_state") REFERENCES public."mcp_oauth_secret"("ref","organization_id","team_id","isolation_state") ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
ALTER TABLE public."hubspot_sync_links" ADD CONSTRAINT "iso33_fk_30f5d27f3f3e24850674" FOREIGN KEY("connection_id","organization_id","team_id","isolation_state") REFERENCES public."hubspot_sync_connections"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
ALTER TABLE public."hubspot_sync_runs" ADD CONSTRAINT "iso33_fk_698937240b48e7d3b644" FOREIGN KEY("connection_id","organization_id","team_id","isolation_state") REFERENCES public."hubspot_sync_connections"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
ALTER TABLE public."hubspot_sync_items" ADD CONSTRAINT "iso33_fk_384317aeae18d06c9376" FOREIGN KEY("run_id","organization_id","team_id","isolation_state") REFERENCES public."hubspot_sync_runs"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
ALTER TABLE public."comms_customer_import_batches" ADD CONSTRAINT "iso33_fk_3674564248899ecb2fd9" FOREIGN KEY("authority_id","organization_id","team_id","isolation_state") REFERENCES public."comms_crm_authorities"("id","organization_id","team_id","isolation_state") ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
ALTER TABLE public."comms_customer_import_batches" ADD CONSTRAINT "iso33_fk_3818356b380fed3a1393" FOREIGN KEY("source_page_id","organization_id","team_id","isolation_state") REFERENCES public."knowledge_pages"("id","organization_id","team_id","isolation_state") ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
ALTER TABLE public."comms_customer_import_batches" ADD CONSTRAINT "iso33_fk_071cf88a2509e6a2a910" FOREIGN KEY("source_version_id","organization_id","team_id","isolation_state") REFERENCES public."knowledge_page_versions"("id","organization_id","team_id","isolation_state") ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
ALTER TABLE public."comms_customer_import_batches" ADD CONSTRAINT "iso33_fk_12020acb25c7e83395ac" FOREIGN KEY("source_attachment_id","organization_id","team_id","isolation_state") REFERENCES public."attachments"("id","organization_id","team_id","isolation_state") ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
ALTER TABLE public."comms_customer_import_rows" ADD CONSTRAINT "iso33_fk_0f923d1ea0826fd12c00" FOREIGN KEY("batch_id","organization_id","team_id","isolation_state") REFERENCES public."comms_customer_import_batches"("id","organization_id","team_id","isolation_state") ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
CREATE TRIGGER isolation_035_stable_parent BEFORE UPDATE ON public."hubspot_sync_links" FOR EACH ROW EXECUTE FUNCTION security.guard_stable_primary_key('connection_id');
CREATE TRIGGER isolation_035_stable_parent BEFORE UPDATE ON public."hubspot_sync_runs" FOR EACH ROW EXECUTE FUNCTION security.guard_stable_primary_key('connection_id,portal_id');
CREATE TRIGGER isolation_035_stable_parent BEFORE UPDATE ON public."hubspot_sync_items" FOR EACH ROW EXECUTE FUNCTION security.guard_stable_primary_key('run_id');
CREATE TRIGGER isolation_035_stable_parent BEFORE UPDATE ON public."comms_customer_import_rows" FOR EACH ROW EXECUTE FUNCTION security.guard_stable_primary_key('batch_id,ordinal,idempotency_key');
GRANT SELECT("id","organization_id","system_managed") ON public."teams" TO nessie_reference_guard_owner;
CREATE POLICY crm33_metadata ON public."teams" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id") ON public."organizations" TO nessie_reference_guard_owner;
CREATE POLICY crm33_metadata ON public."organizations" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id") ON public."users" TO nessie_reference_guard_owner;
CREATE POLICY crm33_metadata ON public."users" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("ref","organization_id","team_id","isolation_state") ON public."mcp_oauth_secret" TO nessie_reference_guard_owner;
CREATE POLICY crm33_metadata ON public."mcp_oauth_secret" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","provider","updated_at","external_org_id","external_team_id","organization_id","team_id","isolation_state") ON public."comms_crm_authorities" TO nessie_reference_guard_owner;
CREATE POLICY crm33_metadata ON public."comms_crm_authorities" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","organization_id","team_id","isolation_state") ON public."knowledge_pages" TO nessie_reference_guard_owner;
CREATE POLICY crm33_metadata ON public."knowledge_pages" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","page_id","attachment_id","organization_id","team_id","isolation_state") ON public."knowledge_page_versions" TO nessie_reference_guard_owner;
CREATE POLICY crm33_metadata ON public."knowledge_page_versions" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","storage_key","content_digest","content_byte_length","size_bytes","created_at","organization_id","team_id","isolation_state") ON public."attachments" TO nessie_reference_guard_owner;
CREATE POLICY crm33_metadata ON public."attachments" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("version_id","scope_type","scope_id") ON public."knowledge_page_version_basis_scopes" TO nessie_reference_guard_owner;
CREATE POLICY crm33_metadata ON public."knowledge_page_version_basis_scopes" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("version_id") ON public."knowledge_page_version_disclosure_sources" TO nessie_reference_guard_owner;
CREATE POLICY crm33_metadata ON public."knowledge_page_version_disclosure_sources" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","portal_id","connection_ref","organization_id","team_id","isolation_state") ON public."hubspot_sync_connections" TO nessie_reference_guard_owner;
CREATE POLICY crm33_metadata ON public."hubspot_sync_connections" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","connection_id","organization_id","team_id","isolation_state") ON public."hubspot_sync_links" TO nessie_reference_guard_owner;
CREATE POLICY crm33_metadata ON public."hubspot_sync_links" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","connection_id","requester_user_id","portal_id","state","organization_id","team_id","isolation_state") ON public."hubspot_sync_runs" TO nessie_reference_guard_owner;
CREATE POLICY crm33_metadata ON public."hubspot_sync_runs" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","run_id","organization_id","team_id","isolation_state") ON public."hubspot_sync_items" TO nessie_reference_guard_owner;
CREATE POLICY crm33_metadata ON public."hubspot_sync_items" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","owner_subject","authority_id","authority_updated_at","provider","source_page_id","source_version_id","source_attachment_id","source_attachment_fingerprint","organization_id","team_id","isolation_state") ON public."comms_customer_import_batches" TO nessie_reference_guard_owner;
CREATE POLICY crm33_metadata ON public."comms_customer_import_batches" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","batch_id","organization_id","team_id","isolation_state") ON public."comms_customer_import_rows" TO nessie_reference_guard_owner;
CREATE POLICY crm33_metadata ON public."comms_customer_import_rows" FOR SELECT TO nessie_reference_guard_owner USING(true);
INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,signature,definition_digest,privilege_digest) SELECT 'security',p.proname,'function',p.proargtypes::text,security.function_contract_digest(p.oid),encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex') FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security' AND p.proname IN ('normalize_customer_import_source','customer_import_pins_visible','customer_import_row_visible','guard_customer_import_record_key','capture_prepared_editor_session','valid_hubspot_sync_connections_references','enforce_hubspot_sync_connections_references','valid_hubspot_sync_links_references','enforce_hubspot_sync_links_references','valid_hubspot_sync_runs_references','enforce_hubspot_sync_runs_references','valid_hubspot_sync_items_references','enforce_hubspot_sync_items_references','valid_comms_customer_import_batches_references','enforce_comms_customer_import_batches_references','valid_comms_customer_import_rows_references','enforce_comms_customer_import_rows_references','crm33_recheck_knowledge_page_versions','crm33_recheck_hubspot_sync_connections');
SELECT security.record_table_contracts('public',ARRAY['agent_local_inference_bindings','attachments','comms_crm_authorities','comms_customer_import_batches','comms_customer_import_rows','hubspot_sync_connections','hubspot_sync_items','hubspot_sync_links','hubspot_sync_runs','knowledge_page_version_basis_scopes','knowledge_page_version_disclosure_sources','knowledge_page_versions','knowledge_pages','mcp_oauth_secret','organizations','teams','users']);
