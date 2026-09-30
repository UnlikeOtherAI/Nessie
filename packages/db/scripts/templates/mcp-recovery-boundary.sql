ALTER TABLE public.agent_trigger_mcp_dependencies ADD COLUMN id uuid NOT NULL DEFAULT gen_random_uuid(),
 ADD COLUMN organization_id uuid, ADD COLUMN team_id uuid,
 ADD COLUMN isolation_state text NOT NULL DEFAULT 'sealed', ADD COLUMN use_receipt_id uuid,
 ADD COLUMN credential_mint_id uuid, ADD COLUMN credential_epoch uuid, ADD COLUMN effective_user_id uuid,
 ADD COLUMN original_authority_kind text, ADD COLUMN original_authority_ref uuid,
 ADD COLUMN original_authority_fence text, ADD COLUMN original_subject_version bigint;
ALTER TABLE public.mcp_credential_failures ADD COLUMN id uuid NOT NULL DEFAULT gen_random_uuid(),
 ADD COLUMN organization_id uuid, ADD COLUMN team_id uuid, ADD COLUMN isolation_state text NOT NULL DEFAULT 'sealed',
 ADD COLUMN use_receipt_id uuid, ADD COLUMN credential_mint_id uuid, ADD COLUMN credential_epoch uuid,
 ADD COLUMN effective_user_id uuid, ADD COLUMN original_authority_kind text, ADD COLUMN original_authority_ref uuid,
 ADD COLUMN original_authority_fence text, ADD COLUMN original_subject_version bigint;
ALTER TABLE public.agent_trigger_mcp_dependencies DROP CONSTRAINT agent_trigger_mcp_dependencies_pkey;
ALTER TABLE public.agent_trigger_mcp_dependencies ADD CONSTRAINT agent_trigger_mcp_dependencies_pkey PRIMARY KEY(id);
CREATE UNIQUE INDEX mcp_trigger_dependency_original_epoch
 ON public.agent_trigger_mcp_dependencies(trigger_id,instance_id,credential_epoch);
ALTER TABLE public.mcp_credential_failures DROP CONSTRAINT mcp_credential_failures_pkey;
ALTER TABLE public.mcp_credential_failures ADD CONSTRAINT mcp_credential_failures_pkey PRIMARY KEY(id);
CREATE UNIQUE INDEX mcp_failure_original_epoch
 ON public.mcp_credential_failures(instance_id,credential_ref,credential_epoch);
ALTER TABLE public.agent_app_connection_requests ADD COLUMN recovery_use_receipt_id uuid,
 ADD COLUMN recovery_credential_epoch uuid;
CREATE UNIQUE INDEX mcp_recovery_card_original_epoch ON public.agent_app_connection_requests
 (organization_id,team_id,origin_run_id,mcp_instance_id,recovery_credential_epoch)
 WHERE isolation_state='active' AND recovery_credential_epoch IS NOT NULL;

-- Old caller refs and launchOrigin JSON do not prove actual credential use.
DO $history$
DECLARE table_name text; primary_column text; model_name text;
BEGIN
 FOR table_name,primary_column,model_name IN SELECT * FROM (VALUES
  ('agent_trigger_mcp_dependencies','id','AgentTriggerMcpDependency'),
  ('mcp_credential_failures','id','McpCredentialFailure')) x LOOP
  EXECUTE format('UPDATE public.%I SET isolation_state=''quarantined''',table_name);
  EXECUTE format('INSERT INTO security.quarantine_entries(table_name,row_locator,reason_code)
   SELECT %L,jsonb_build_object(%L,%I,''instanceId'',instance_id),''MCP_ACTUAL_CREDENTIAL_USE_UNPROVEN'' FROM public.%I',
   table_name,primary_column,primary_column,table_name);
  EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',table_name);
  EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY',table_name);
  EXECUTE format('ALTER TABLE public.%I OWNER TO nessie_data_owner',table_name);
  EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC',table_name);
  EXECUTE format('GRANT SELECT,INSERT,UPDATE,DELETE ON public.%I TO nessie_runtime',table_name);
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT iso39_original_use_floor CHECK(
   isolation_state IN (''active'',''sealed'',''quarantined'') AND (isolation_state<>''active'' OR (
    organization_id IS NOT NULL AND team_id IS NOT NULL AND use_receipt_id IS NOT NULL
    AND credential_mint_id IS NOT NULL AND credential_epoch IS NOT NULL AND effective_user_id IS NOT NULL
    AND original_authority_kind IN (''human_session'',''job_claim'') AND original_authority_ref IS NOT NULL
    AND original_authority_fence IS NOT NULL AND original_subject_version IS NOT NULL)))',table_name);
  EXECUTE format('CREATE TRIGGER isolation_000_owner BEFORE INSERT OR UPDATE ON public.%I
   FOR EACH ROW EXECUTE FUNCTION security.guard_content_owner(''organization_id'',''team_id'','''')',table_name);
  EXECUTE format('CREATE TRIGGER isolation_090_parent_serial BEFORE INSERT OR UPDATE OR DELETE ON public.%I
   FOR EACH ROW EXECUTE FUNCTION security.serialize_parent_metadata(%L)',table_name,
   primary_column||',instance_id,credential_ref,credential_mint_id,credential_epoch,organization_id,team_id,isolation_state');
  EXECUTE format('CREATE TRIGGER isolation_030_stable_identity BEFORE UPDATE ON public.%I
   FOR EACH ROW EXECUTE FUNCTION security.guard_stable_primary_key(%L)',table_name,
   'id');
  EXECUTE format('CREATE INDEX %I ON public.%I(organization_id,team_id) WHERE isolation_state=''active''',
   'iso39_'||table_name||'_owner',table_name);
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT iso39_actual_use_receipt FOREIGN KEY(use_receipt_id)
   REFERENCES security.mcp_credential_use_receipts(id) ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED',table_name);
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT iso39_actual_credential_mint FOREIGN KEY(credential_mint_id)
   REFERENCES security.mcp_credential_origins(mint_id) ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED',table_name);
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT iso39_actual_team FOREIGN KEY(team_id,organization_id)
   REFERENCES public.teams(id,organization_id) DEFERRABLE INITIALLY DEFERRED NOT VALID',table_name);
  INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,model_name,model_class,org_column,team_column)
   VALUES('public',table_name,'table',model_name,'T','organization_id','team_id');
 END LOOP;
END $history$;
UPDATE public.agent_app_connection_requests SET isolation_state='quarantined'
 WHERE recovery_credential_ref IS NOT NULL;
INSERT INTO security.quarantine_entries(table_name,row_locator,reason_code)
 SELECT 'agent_app_connection_requests',jsonb_build_object('id',id),'MCP_RECOVERY_ORIGINAL_USE_UNPROVEN'
 FROM public.agent_app_connection_requests WHERE recovery_credential_ref IS NOT NULL;

CREATE FUNCTION security.mcp_captured_credential_visible(receipt uuid,instance uuid,target_ref text,mint uuid,epoch uuid)
RETURNS boolean LANGUAGE sql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $visible$
 WITH original AS (SELECT security.verified_scope() s)
 SELECT COALESCE(EXISTS(SELECT 1 FROM security.mcp_credential_use_receipts r CROSS JOIN original
  JOIN security.mcp_credential_origins o ON o.ref=r.credential_ref AND o.mint_id=r.credential_mint_id
   AND o.organization_id=r.organization_id AND o.team_id=r.team_id AND o.owner_user_id=r.credential_owner_id
  WHERE r.id=receipt AND r.instance_id=instance AND r.credential_ref=target_ref
   AND (mint IS NULL OR r.credential_mint_id=mint) AND r.credential_epoch=epoch AND s->>'principalKind'='user'
   AND r.organization_id::text=s->>'organizationId' AND r.team_id::text=s->>'teamId'
   AND (s->>'expiresAt')::bigint>extract(epoch FROM clock_timestamp())*1000
   AND (s->>'authorityKind'<>'job_claim' OR security.mcp_original_job_wall_clock(security.verified_team_frame()))
   AND security.private_pa_mcp_server_instances_visible(r.instance_id)
   AND ((r.credential_audience='private' AND r.credential_owner_id::text=s->>'principalId')
    OR (r.credential_audience='mcp_api_key' AND r.credential_placement_id=r.instance_id
     AND EXISTS(SELECT 1 FROM public.mcp_server_instances i JOIN public.mcp_catalog_entries c ON c.id=i.catalog_entry_id
      WHERE i.id=r.instance_id AND i.organization_id=r.organization_id AND i.team_id=r.team_id
       AND i.isolation_state='active' AND i.scope_type NOT IN ('user','system') AND c.isolation_state='active'
       AND c.api_key_configuration_valid AND c.visibility='public' AND c.status='published')))),false)
$visible$;
CREATE POLICY original_mcp_recovery ON public.mcp_credential_failures TO nessie_runtime
 USING(isolation_state='active' AND security.mcp_captured_credential_visible(use_receipt_id,instance_id,
  credential_ref,credential_mint_id,credential_epoch))
 WITH CHECK(isolation_state='active' AND security.mcp_captured_credential_visible(use_receipt_id,instance_id,
  credential_ref,credential_mint_id,credential_epoch));
CREATE POLICY original_mcp_recovery ON public.agent_trigger_mcp_dependencies TO nessie_runtime
 USING(isolation_state='active' AND security.private_pa_agent_triggers_visible(trigger_id)
  AND security.mcp_captured_credential_visible(use_receipt_id,instance_id,credential_ref,credential_mint_id,credential_epoch))
 WITH CHECK(isolation_state='active' AND security.private_pa_agent_triggers_visible(trigger_id)
  AND security.mcp_captured_credential_visible(use_receipt_id,instance_id,credential_ref,credential_mint_id,credential_epoch));
CREATE POLICY original_mcp_recovery ON public.agent_app_connection_requests AS RESTRICTIVE TO nessie_runtime
 USING(recovery_credential_ref IS NULL OR security.mcp_captured_credential_visible(recovery_use_receipt_id,
  mcp_instance_id,recovery_credential_ref,NULL,recovery_credential_epoch))
 WITH CHECK(recovery_credential_ref IS NULL OR security.mcp_captured_credential_visible(recovery_use_receipt_id,
  mcp_instance_id,recovery_credential_ref,NULL,recovery_credential_epoch));

CREATE FUNCTION security.capture_mcp_recovery_original_use() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $capture$
DECLARE r security.mcp_credential_use_receipts; current_revision integer; s jsonb; context jsonb;
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 s:=security.require_team_scope();
 PERFORM pg_advisory_xact_lock(hashtextextended('nessie.parent.metadata.v1:'||
  (s->>'organizationId')||':'||(s->>'teamId'),2300));
 IF TG_TABLE_NAME='agent_app_connection_requests' THEN
  IF NEW.recovery_credential_ref IS NULL THEN
   IF NEW.recovery_use_receipt_id IS NOT NULL OR NEW.recovery_credential_epoch IS NOT NULL THEN
    RAISE EXCEPTION 'Unexpected recovery provenance' USING ERRCODE='23514'; END IF;
   RETURN NEW;
  END IF;
  IF TG_OP='UPDATE' THEN
   IF NEW.recovery_use_receipt_id IS DISTINCT FROM OLD.recovery_use_receipt_id
    OR NEW.recovery_credential_epoch IS DISTINCT FROM OLD.recovery_credential_epoch
    OR NEW.recovery_credential_ref IS DISTINCT FROM OLD.recovery_credential_ref
    OR NEW.mcp_instance_id IS DISTINCT FROM OLD.mcp_instance_id THEN
    RAISE EXCEPTION 'Recovery original use is immutable' USING ERRCODE='23514'; END IF;
   RETURN NEW;
  END IF;
  r:=security.original_mcp_use_receipt(NEW.recovery_use_receipt_id);
  context:=security.mcp_original_execution_context();
  IF r.original_authority_kind<>'job_claim' OR NEW.requested_by_user_id IS DISTINCT FROM r.effective_user_id
   OR NEW.mcp_instance_id IS DISTINCT FROM r.instance_id OR NEW.recovery_credential_ref IS DISTINCT FROM r.credential_ref
   OR NEW.origin_run_id::text IS DISTINCT FROM context->>'runId' OR NEW.thread_id::text IS DISTINCT FROM context->>'threadId'
   OR NEW.agent_id::text IS DISTINCT FROM context->>'agentId'
   OR (NEW.recovery_credential_epoch IS NOT NULL AND NEW.recovery_credential_epoch<>r.credential_epoch) THEN
   RAISE EXCEPTION 'Original recovery destination required' USING ERRCODE='42501'; END IF;
  NEW.recovery_credential_epoch:=r.credential_epoch; RETURN NEW;
 END IF;
 IF TG_TABLE_NAME='mcp_credential_failures' AND TG_OP='UPDATE' THEN
  IF NEW IS DISTINCT FROM OLD THEN RAISE EXCEPTION 'Credential rejection epoch is immutable' USING ERRCODE='23514'; END IF;
  RETURN NEW;
 END IF;
 r:=security.original_mcp_use_receipt(NEW.use_receipt_id);
 IF NEW.instance_id IS DISTINCT FROM r.instance_id OR NEW.credential_ref IS DISTINCT FROM r.credential_ref
  OR (NEW.credential_mint_id IS NOT NULL AND NEW.credential_mint_id<>r.credential_mint_id)
  OR (NEW.credential_epoch IS NOT NULL AND NEW.credential_epoch<>r.credential_epoch)
  OR (NEW.effective_user_id IS NOT NULL AND NEW.effective_user_id<>r.effective_user_id)
  OR (NOT (TG_TABLE_NAME='agent_trigger_mcp_dependencies' AND TG_OP='UPDATE') AND (
     (NEW.original_authority_kind IS NOT NULL AND NEW.original_authority_kind<>r.original_authority_kind)
  OR (NEW.original_authority_ref IS NOT NULL AND NEW.original_authority_ref<>r.original_authority_ref)
  OR (NEW.original_authority_fence IS NOT NULL AND NEW.original_authority_fence<>r.original_authority_fence)
  OR (NEW.original_subject_version IS NOT NULL AND NEW.original_subject_version<>r.subject_version))) THEN
  RAISE EXCEPTION 'Original selected credential required' USING ERRCODE='42501'; END IF;
 IF TG_TABLE_NAME='agent_trigger_mcp_dependencies' THEN
  SELECT health_revision INTO current_revision FROM public.agent_triggers WHERE id=NEW.trigger_id
   AND source_authority_ref=r.trigger_authority_ref AND source_authority_fence=r.trigger_authority_fence
   AND organization_id=r.organization_id AND team_id=r.team_id AND isolation_state='active';
  IF r.trigger_id IS DISTINCT FROM NEW.trigger_id OR current_revision IS NULL
   OR (NEW.paused_health_revision IS NOT NULL AND NEW.paused_health_revision<>current_revision
    AND NOT EXISTS(SELECT 1 FROM security.mcp_health_terminal_permits p WHERE p.backend_pid=pg_backend_pid()
     AND p.full_xid=pg_current_xact_id() AND p.use_receipt_id=r.id AND p.trigger_id=r.trigger_id
     AND p.paused_at IS NULL AND p.expires_at>clock_timestamp() AND p.initial_health_revision=current_revision
     AND NEW.paused_health_revision=p.initial_health_revision+1)) THEN
   RAISE EXCEPTION 'Original trigger health revision required' USING ERRCODE='42501'; END IF;
 END IF;
 IF TG_TABLE_NAME='agent_trigger_mcp_dependencies' AND TG_OP='UPDATE' THEN
  IF (to_jsonb(NEW)-ARRAY['use_receipt_id','paused_health_revision']) IS DISTINCT FROM
   (to_jsonb(OLD)-ARRAY['use_receipt_id','paused_health_revision']) OR OLD.trigger_id IS DISTINCT FROM r.trigger_id
   OR OLD.instance_id<>r.instance_id OR OLD.credential_ref<>r.credential_ref
   OR OLD.credential_mint_id<>r.credential_mint_id OR OLD.credential_epoch<>r.credential_epoch THEN
   RAISE EXCEPTION 'Original dependency epoch and source are immutable' USING ERRCODE='23514'; END IF;
  NEW.use_receipt_id:=OLD.use_receipt_id; RETURN NEW;
 END IF;
 NEW.credential_mint_id:=r.credential_mint_id; NEW.credential_epoch:=r.credential_epoch;
 NEW.effective_user_id:=r.effective_user_id; NEW.original_authority_kind:=r.original_authority_kind;
 NEW.original_authority_ref:=r.original_authority_ref; NEW.original_authority_fence:=r.original_authority_fence;
 NEW.original_subject_version:=r.subject_version;
 IF TG_TABLE_NAME='mcp_credential_failures' THEN NEW.failed_at:=clock_timestamp(); END IF;
 RETURN NEW;
END $capture$;
CREATE TRIGGER isolation_020_original_use BEFORE INSERT OR UPDATE ON public.agent_trigger_mcp_dependencies
 FOR EACH ROW EXECUTE FUNCTION security.capture_mcp_recovery_original_use();
CREATE TRIGGER isolation_020_original_use BEFORE INSERT OR UPDATE ON public.mcp_credential_failures
 FOR EACH ROW EXECUTE FUNCTION security.capture_mcp_recovery_original_use();
CREATE TRIGGER isolation_020_original_recovery_use BEFORE INSERT OR UPDATE ON public.agent_app_connection_requests
 FOR EACH ROW EXECUTE FUNCTION security.capture_mcp_recovery_original_use();

-- Quarantined histories are retained; only proved active ownership cascades.
ALTER TABLE public.agent_trigger_mcp_dependencies DROP CONSTRAINT agent_trigger_mcp_dependencies_trigger_id_fkey,
 DROP CONSTRAINT agent_trigger_mcp_dependencies_instance_id_fkey;
ALTER TABLE public.mcp_credential_failures DROP CONSTRAINT mcp_credential_failures_instance_id_fkey;
ALTER TABLE public.agent_trigger_mcp_dependencies ADD CONSTRAINT agent_trigger_mcp_dependencies_trigger_id_fkey
 FOREIGN KEY(trigger_id) REFERENCES public.agent_triggers(id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
ALTER TABLE public.agent_trigger_mcp_dependencies ADD CONSTRAINT agent_trigger_mcp_dependencies_instance_id_fkey
 FOREIGN KEY(instance_id) REFERENCES public.mcp_server_instances(id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
ALTER TABLE public.mcp_credential_failures ADD CONSTRAINT mcp_credential_failures_instance_id_fkey
 FOREIGN KEY(instance_id) REFERENCES public.mcp_server_instances(id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
ALTER TABLE public.agent_trigger_mcp_dependencies ADD CONSTRAINT iso39_trigger_original_tuple
 FOREIGN KEY(trigger_id,organization_id,team_id,isolation_state)
 REFERENCES public.agent_triggers(id,organization_id,team_id,isolation_state) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED NOT VALID;
ALTER TABLE public.agent_trigger_mcp_dependencies ADD CONSTRAINT iso39_instance_original_tuple
 FOREIGN KEY(instance_id,organization_id,team_id,isolation_state)
 REFERENCES public.mcp_server_instances(id,organization_id,team_id,isolation_state) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED NOT VALID;
ALTER TABLE public.mcp_credential_failures ADD CONSTRAINT iso39_instance_original_tuple
 FOREIGN KEY(instance_id,organization_id,team_id,isolation_state)
 REFERENCES public.mcp_server_instances(id,organization_id,team_id,isolation_state) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED NOT VALID;
