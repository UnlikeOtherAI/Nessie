-- One exact rejection may retire its own configured source at commit. This is
-- backend/xid metadata, never a replacement source, session or content grant.
CREATE TABLE security.mcp_health_terminal_permits (
 backend_pid integer NOT NULL, full_xid xid8 NOT NULL, use_receipt_id uuid NOT NULL,
 organization_id uuid NOT NULL, team_id uuid NOT NULL, effective_user_id uuid NOT NULL,
 subject_version bigint NOT NULL, claim_ref uuid NOT NULL, claim_fence text NOT NULL,
 source_authority_ref uuid NOT NULL, source_authority_fence text NOT NULL, trigger_id uuid NOT NULL,
 credential_mint_id uuid NOT NULL, credential_epoch uuid NOT NULL, execution_run_id uuid NOT NULL,
 execution_token_digest text NOT NULL, initial_generation bigint NOT NULL, initial_health_revision integer NOT NULL,
 expires_at timestamptz NOT NULL, final_generation bigint, final_health_revision integer, paused_at timestamptz,
 PRIMARY KEY(backend_pid,full_xid,use_receipt_id), UNIQUE(backend_pid,full_xid,trigger_id)
);
ALTER TABLE security.mcp_health_terminal_permits OWNER TO nessie_data_owner;
ALTER TABLE security.mcp_health_terminal_permits ENABLE ROW LEVEL SECURITY;
ALTER TABLE security.mcp_health_terminal_permits FORCE ROW LEVEL SECURITY;
REVOKE ALL ON security.mcp_health_terminal_permits FROM PUBLIC;
GRANT SELECT,INSERT,UPDATE ON security.mcp_health_terminal_permits TO nessie_reference_guard_owner;
GRANT SELECT ON security.mcp_health_terminal_permits TO nessie_scope_verifier;
CREATE POLICY fixed_original_metadata ON security.mcp_health_terminal_permits TO nessie_reference_guard_owner
 USING(true) WITH CHECK(true);
CREATE POLICY exact_terminal_verifier ON security.mcp_health_terminal_permits FOR SELECT TO nessie_scope_verifier USING(true);
INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,model_class)
 VALUES('security','mcp_health_terminal_permits','table','PRIVATE_AUTHORITY');
GRANT SELECT(health_reason,health_revision) ON public.agent_triggers TO nessie_reference_guard_owner,nessie_scope_verifier;
GRANT EXECUTE ON FUNCTION security.verified_team_frame() TO nessie_reference_guard_owner;
GRANT SELECT(id,organization_id,team_id,isolation_state,use_receipt_id,instance_id,credential_ref,
 credential_mint_id,credential_epoch) ON public.mcp_credential_failures TO nessie_reference_guard_owner;
GRANT SELECT(id,organization_id,team_id,isolation_state,trigger_id,instance_id,credential_ref,
 credential_mint_id,credential_epoch,paused_health_revision) ON public.agent_trigger_mcp_dependencies
 TO nessie_reference_guard_owner;
GRANT SELECT(id,organization_id,team_id,isolation_state,recovery_use_receipt_id,recovery_credential_epoch,
 recovery_credential_ref,mcp_instance_id,origin_run_id,thread_id,agent_id,requested_by_user_id,status,expires_at)
 ON public.agent_app_connection_requests TO nessie_reference_guard_owner;
CREATE POLICY original_mcp_terminal_metadata ON public.mcp_credential_failures FOR SELECT TO nessie_reference_guard_owner USING(true);
CREATE POLICY original_mcp_terminal_metadata ON public.agent_trigger_mcp_dependencies FOR SELECT TO nessie_reference_guard_owner USING(true);
CREATE POLICY original_mcp_terminal_metadata ON public.agent_app_connection_requests FOR SELECT TO nessie_reference_guard_owner USING(true);

CREATE FUNCTION security.configured_source_terminal_commit_permitted(grant_id uuid,fence text,source jsonb)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $permit$
DECLARE f jsonb:=security.verified_team_frame(); p security.mcp_health_terminal_permits;
BEGIN
 IF NOT security.mcp_original_job_wall_clock(f) OR source->>'kind'<>'agent_trigger'
  OR COALESCE((source->>'active')::boolean,true) THEN RETURN false; END IF;
 SELECT t.* INTO p FROM security.mcp_health_terminal_permits t WHERE t.backend_pid=pg_backend_pid()
  AND t.full_xid=pg_current_xact_id() AND t.source_authority_ref=grant_id AND t.source_authority_fence=fence
  AND t.organization_id::text=f->>7 AND t.team_id::text=f->>8 AND t.effective_user_id::text=f->>10
  AND t.subject_version::text=f->>11 AND t.claim_ref::text=f->>13 AND t.claim_fence=f->>14
  AND t.expires_at>clock_timestamp() AND t.paused_at IS NOT NULL
  AND t.trigger_id::text=source->>'id' AND t.final_generation::text=source->>'generation'
  AND t.organization_id::text=source->>'organizationId' AND t.team_id::text=source->>'teamId'
  AND t.source_authority_ref::text=source->>'sourceAuthorityRef' AND t.source_authority_fence=source->>'sourceAuthorityFence';
 RETURN p.use_receipt_id IS NOT NULL AND EXISTS(SELECT 1 FROM public.agent_triggers t
  WHERE t.id=p.trigger_id AND t.organization_id=p.organization_id AND t.team_id=p.team_id AND t.isolation_state='active'
   AND t.source_authority_ref=p.source_authority_ref AND t.source_authority_fence=p.source_authority_fence
   AND t.source_authority_generation=p.final_generation AND t.health_revision=p.final_health_revision
   AND NOT t.enabled AND t.status::text='needs_reauthorization' AND t.health_reason='connector_credential_rejected');
END $permit$;
ALTER FUNCTION security.configured_source_terminal_commit_permitted(uuid,text,jsonb) OWNER TO nessie_scope_verifier;
REVOKE ALL ON FUNCTION security.configured_source_terminal_commit_permitted(uuid,text,jsonb) FROM PUBLIC;

CREATE FUNCTION security.prepare_original_mcp_trigger_pause(target uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $prepare$
DECLARE s jsonb:=security.require_team_scope(); r security.mcp_credential_use_receipts;
 p security.mcp_health_terminal_permits; context jsonb;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('nessie.parent.metadata.v1:'||
  (s->>'organizationId')||':'||(s->>'teamId'),2300));
 r:=security.original_mcp_use_receipt(target);
 IF r.original_authority_kind<>'job_claim' OR r.trigger_id IS NULL
  OR r.source_kind<>'agent_trigger' OR r.source_ref IS DISTINCT FROM r.trigger_id
  OR r.source_authority_ref IS DISTINCT FROM r.trigger_authority_ref
  OR r.source_authority_fence IS DISTINCT FROM r.trigger_authority_fence
  OR r.source_generation IS DISTINCT FROM r.trigger_generation THEN
  RAISE EXCEPTION 'Original rejected trigger execution required' USING ERRCODE='42501'; END IF;
 context:=security.mcp_original_execution_context();
 IF context->>'triggerId' IS DISTINCT FROM r.trigger_id::text
  OR context->>'runId' IS DISTINCT FROM r.execution_run_id::text
  OR context->>'executorDigest' IS DISTINCT FROM r.execution_token_digest THEN
  RAISE EXCEPTION 'Original trigger execution changed' USING ERRCODE='42501'; END IF;
 INSERT INTO security.mcp_health_terminal_permits(backend_pid,full_xid,use_receipt_id,organization_id,team_id,
  effective_user_id,subject_version,claim_ref,claim_fence,source_authority_ref,source_authority_fence,trigger_id,
  credential_mint_id,credential_epoch,execution_run_id,execution_token_digest,initial_generation,initial_health_revision,expires_at)
 VALUES(pg_backend_pid(),pg_current_xact_id(),r.id,r.organization_id,r.team_id,r.effective_user_id,r.subject_version,
  r.original_authority_ref,r.original_authority_fence,r.source_authority_ref,r.source_authority_fence,r.trigger_id,
  r.credential_mint_id,r.credential_epoch,r.execution_run_id,r.execution_token_digest,r.trigger_generation,r.trigger_health_revision,
  LEAST(r.expires_at,to_timestamp((s->>'expiresAt')::numeric/1000))) ON CONFLICT DO NOTHING;
 SELECT * INTO p FROM security.mcp_health_terminal_permits WHERE backend_pid=pg_backend_pid()
  AND full_xid=pg_current_xact_id() AND use_receipt_id=r.id AND expires_at>clock_timestamp();
 IF p.use_receipt_id IS NULL OR p.credential_mint_id<>r.credential_mint_id OR p.credential_epoch<>r.credential_epoch
  OR p.execution_token_digest<>r.execution_token_digest THEN
  RAISE EXCEPTION 'Original transaction permit refused' USING ERRCODE='42501'; END IF;
 RETURN jsonb_build_object('triggerId',r.trigger_id,'healthRevision',r.trigger_health_revision+1,
  'reason','connector_credential_rejected','status','needs_reauthorization');
END $prepare$;

CREATE FUNCTION security.capture_original_mcp_trigger_pause() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $pause$
DECLARE s jsonb; p security.mcp_health_terminal_permits; r security.mcp_credential_use_receipts; context jsonb;
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NEW.enabled IS NOT DISTINCT FROM OLD.enabled AND NEW.status IS NOT DISTINCT FROM OLD.status
  AND NEW.health_reason IS NOT DISTINCT FROM OLD.health_reason AND NEW.health_revision IS NOT DISTINCT FROM OLD.health_revision
  AND NEW.source_authority_generation IS NOT DISTINCT FROM OLD.source_authority_generation THEN RETURN NEW; END IF;
 s:=security.require_team_scope();
 IF s->>'authorityKind'<>'job_claim' OR NEW.health_reason IS DISTINCT FROM 'connector_credential_rejected' THEN RETURN NEW; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('nessie.parent.metadata.v1:'||
  (s->>'organizationId')||':'||(s->>'teamId'),2300));
 SELECT * INTO p FROM security.mcp_health_terminal_permits WHERE backend_pid=pg_backend_pid()
  AND full_xid=pg_current_xact_id() AND trigger_id=OLD.id AND paused_at IS NULL AND expires_at>clock_timestamp();
 IF p.use_receipt_id IS NULL THEN RAISE EXCEPTION 'Original rejection transaction required' USING ERRCODE='42501'; END IF;
 r:=security.original_mcp_use_receipt(p.use_receipt_id); context:=security.mcp_original_execution_context();
 IF NOT OLD.enabled OR OLD.status::text<>'active' OR NEW.enabled OR NEW.status::text<>'needs_reauthorization'
  OR OLD.health_revision<>p.initial_health_revision OR NEW.health_revision<>p.initial_health_revision+1
  OR OLD.source_authority_generation<>p.initial_generation OR NEW.source_authority_generation<>p.initial_generation+1
  OR (to_jsonb(NEW)-ARRAY['enabled','status','health_reason','health_detail','health_revision','source_authority_generation','updated_at'])
   IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['enabled','status','health_reason','health_detail','health_revision','source_authority_generation','updated_at'])
  -- A rejection keeps its first immutable receipt. Another genuine use of
  -- those same bytes must prove its own source and the original audience.
  OR NOT EXISTS(SELECT 1 FROM public.mcp_credential_failures f WHERE
    f.organization_id=r.organization_id AND f.team_id=r.team_id AND f.isolation_state='active'
    AND f.instance_id=r.instance_id AND f.credential_ref=r.credential_ref
    AND f.credential_mint_id=r.credential_mint_id AND f.credential_epoch=r.credential_epoch
    AND security.mcp_captured_credential_visible(f.use_receipt_id,f.instance_id,
     f.credential_ref,f.credential_mint_id,f.credential_epoch))
  OR NOT EXISTS(SELECT 1 FROM public.agent_trigger_mcp_dependencies d WHERE d.trigger_id=r.trigger_id
    AND d.instance_id=r.instance_id AND d.credential_mint_id=r.credential_mint_id AND d.credential_epoch=r.credential_epoch
    AND d.organization_id=r.organization_id AND d.team_id=r.team_id AND d.isolation_state='active'
    AND d.paused_health_revision=p.initial_health_revision+1)
  OR NOT EXISTS(SELECT 1 FROM public.agent_app_connection_requests c WHERE c.recovery_use_receipt_id=r.id
    AND c.organization_id=r.organization_id AND c.team_id=r.team_id AND c.isolation_state='active'
    AND c.recovery_credential_ref=r.credential_ref AND c.recovery_credential_epoch=r.credential_epoch
    AND c.mcp_instance_id=r.instance_id AND c.origin_run_id=r.execution_run_id AND c.expires_at>clock_timestamp()
    AND c.thread_id::text=context->>'threadId' AND c.agent_id::text=context->>'agentId'
    AND c.requested_by_user_id=r.effective_user_id AND c.status::text='offered') THEN
  RAISE EXCEPTION 'Exact rejection and recovery effects required before pause' USING ERRCODE='42501'; END IF;
 UPDATE security.mcp_health_terminal_permits SET final_generation=NEW.source_authority_generation,
  final_health_revision=NEW.health_revision,paused_at=clock_timestamp()
 WHERE backend_pid=pg_backend_pid() AND full_xid=pg_current_xact_id() AND use_receipt_id=r.id
  AND paused_at IS NULL AND expires_at>clock_timestamp();
 IF NOT FOUND THEN RAISE EXCEPTION 'Original rejection lifetime expired' USING ERRCODE='42501'; END IF;
 RETURN NEW;
END $pause$;
CREATE TRIGGER isolation_075_original_rejection BEFORE UPDATE ON public.agent_triggers
 FOR EACH ROW EXECUTE FUNCTION security.capture_original_mcp_trigger_pause();

-- Runs as the ordinary original content caller. No table mutation privilege
-- is added to the metadata owner; the capture trigger proves this transition.
CREATE FUNCTION security.pause_original_mcp_trigger(target uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER VOLATILE SET search_path=pg_catalog,security AS $final$
DECLARE metadata jsonb; changed uuid;
BEGIN
 metadata:=security.prepare_original_mcp_trigger_pause(target);
 UPDATE public.agent_triggers SET enabled=false,status='needs_reauthorization',
  health_reason='connector_credential_rejected',health_detail='The connector rejected its credential.',
  health_revision=(metadata->>'healthRevision')::integer,updated_at=clock_timestamp()
 WHERE id=(metadata->>'triggerId')::uuid AND enabled AND status::text='active'
  AND health_revision=(metadata->>'healthRevision')::integer-1 RETURNING id INTO changed;
 IF changed IS NULL THEN
  PERFORM security.assert_original_mcp_credential_use(target);
  IF NOT EXISTS(SELECT 1 FROM public.agent_triggers WHERE id=(metadata->>'triggerId')::uuid AND NOT enabled
    AND status::text='needs_reauthorization' AND health_reason='connector_credential_rejected'
    AND health_revision=(metadata->>'healthRevision')::integer) THEN
   RAISE EXCEPTION 'Original terminal revision refused' USING ERRCODE='42501'; END IF;
 END IF;
 PERFORM security.assert_original_mcp_credential_use(target);
 RETURN metadata;
END $final$;

CREATE FUNCTION security.recheck_original_mcp_terminal_commit() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $commit$
BEGIN
 IF NEW.paused_at IS NOT NULL THEN PERFORM security.original_mcp_use_receipt(NEW.use_receipt_id); END IF;
 RETURN NULL;
END $commit$;
CREATE CONSTRAINT TRIGGER original_mcp_terminal_commit AFTER INSERT OR UPDATE ON security.mcp_health_terminal_permits
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.recheck_original_mcp_terminal_commit();
