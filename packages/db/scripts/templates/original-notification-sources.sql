-- Private source locks. Inputs below never come from a serving caller: the
-- only entry derives them from the sealed original AUTH212 request control.
CREATE FUNCTION security.lock_notification_issuer(kind text,ref uuid,fence text,actor uuid,
 version bigint,org uuid,team uuid) RETURNS timestamptz
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $issuer$
DECLARE expiry timestamptz; voice record;
BEGIN
 IF kind='human_session' THEN
  PERFORM 1 FROM public.auth_sessions WHERE id=ref AND user_id=actor AND revoked_at IS NULL FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Original notification session retired' USING ERRCODE='42501'; END IF;
  RETURN 'infinity'::timestamptz;
 ELSIF kind='agent_credential' THEN
  SELECT expires_at INTO expiry FROM public.agent_access_credentials
   WHERE id=ref AND organization_id=org AND team_id=team AND user_id=actor
    AND token_version::text=fence AND token_version=version AND isolation_state='active'
    AND revoked_at IS NULL FOR SHARE;
 ELSIF kind='voice_credential' THEN
  SELECT installation_id,session_id,expires_at INTO voice FROM public.voice_device_credentials
   WHERE id=ref AND organization_id=org AND team_id=team AND user_id=actor
    AND token_version::text=fence AND token_version=version AND isolation_state='active'
    AND revoked_at IS NULL FOR SHARE;
  IF voice.installation_id IS NULL THEN
   RAISE EXCEPTION 'Original notification voice credential retired' USING ERRCODE='42501'; END IF;
  PERFORM 1 FROM public.voice_installations WHERE id=voice.installation_id
   AND organization_id=org AND user_id=actor AND revoked_at IS NULL FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Original notification installation retired' USING ERRCODE='42501'; END IF;
  PERFORM 1 FROM public.auth_sessions WHERE id::text=voice.session_id AND user_id=actor
   AND revoked_at IS NULL FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Original notification voice session retired' USING ERRCODE='42501'; END IF;
  expiry:=voice.expires_at;
 ELSE RAISE EXCEPTION 'Original notification issuer refused' USING ERRCODE='42501'; END IF;
 IF expiry IS NULL OR expiry<=clock_timestamp() THEN
  RAISE EXCEPTION 'Original notification credential expired' USING ERRCODE='42501'; END IF;
 RETURN expiry;
END $issuer$;
ALTER FUNCTION security.lock_notification_issuer(text,uuid,text,uuid,bigint,uuid,uuid)
 OWNER TO nessie_notification_commit_owner;
REVOKE ALL ON FUNCTION security.lock_notification_issuer(text,uuid,text,uuid,bigint,uuid,uuid) FROM PUBLIC;

CREATE FUNCTION security.lock_original_notification_author(receipt_id uuid,receipt_fence text) RETURNS timestamptz
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $author$
DECLARE r security.uoa_family_use_receipts; c jsonb; binding_expiry timestamptz;
 job security.job_claim_receipts; sweep security.sweep_claim_receipts; boot security.worker_boot_receipts;
 grant_row security.source_authority_grants; source jsonb; source_table text; source_id uuid; expiry timestamptz;
 issuer_expiry timestamptz; queue_id uuid; target_id uuid;
BEGIN
 SELECT a.* INTO r FROM security.uoa_family_use_receipts a WHERE a.id=receipt_id AND a.fence=receipt_fence
  AND a.purpose='push_recipient_personal_settings' AND a.consumed_at IS NOT NULL FOR SHARE;
 IF r.id IS NULL THEN RAISE EXCEPTION 'Original notification request missing' USING ERRCODE='42501'; END IF;
 c:=r.request_control;
 IF c->>'kind' IN ('interactive_session','credential_authority') THEN
  IF c->>'kind'='interactive_session' THEN
   SELECT b.expires_at INTO binding_expiry FROM security.session_authority_bindings b
    WHERE b.session_id=(c->>'authorityRef')::uuid AND b.scope_generation=(c->>'authorityFence')::bigint
     AND b.principal_id::text=c->>'principalId' AND b.subject_version::text=c->>'subjectVersion'
     AND b.organization_id=r.organization_id AND b.team_id=r.team_id FOR SHARE;
   issuer_expiry:=security.lock_notification_issuer('human_session',(c->>'authorityRef')::uuid,
    c->>'authorityFence',(c->>'principalId')::uuid,(c->>'subjectVersion')::bigint,r.organization_id,r.team_id);
  ELSE
   SELECT b.expires_at INTO binding_expiry FROM security.credential_authority_bindings b
    WHERE b.credential_kind=c->>'issuerId' AND b.credential_id=(c->>'authorityRef')::uuid
     AND b.credential_fence=c->>'authorityFence' AND b.principal_id::text=c->>'principalId'
     AND b.subject_version::text=c->>'subjectVersion' AND b.organization_id=r.organization_id
     AND b.team_id=r.team_id FOR SHARE;
   issuer_expiry:=security.lock_notification_issuer(c->>'issuerId',(c->>'authorityRef')::uuid,
    c->>'authorityFence',(c->>'principalId')::uuid,(c->>'subjectVersion')::bigint,r.organization_id,r.team_id);
  END IF;
  IF binding_expiry IS NULL THEN
   RAISE EXCEPTION 'Original notification binding retired' USING ERRCODE='42501'; END IF;
  expiry:=LEAST(binding_expiry,issuer_expiry);
 ELSIF c->>'kind' IN ('job_receipt','sweep_receipt') THEN
  IF c->>'kind'='job_receipt' THEN
   SELECT a.* INTO job FROM security.job_claim_receipts a WHERE a.id=(c->>'authorityRef')::uuid
    AND a.fence=c->>'authorityFence' AND a.organization_id=r.organization_id AND a.team_id=r.team_id
    AND a.principal_kind='user' AND a.principal_id=c->>'principalId'
    AND a.subject_version::text=c->>'subjectVersion' AND a.settled_at IS NULL FOR SHARE;
   IF job.id IS NULL OR job.admission_expires_at IS NULL OR job.admission_digest<>job.nonce_digest THEN
    RAISE EXCEPTION 'Original notification job retired' USING ERRCODE='42501'; END IF;
   SELECT q.id INTO queue_id FROM public.queue_jobs q WHERE q.id=job.queue_job_id
    AND q.organization_id=r.organization_id AND q.team_id=r.team_id AND q.isolation_state='active'
    AND q.data_kind='TEAM_CONTENT_JOB' AND q.status='processing' AND q.attempt=job.attempt
    AND q.claim_receipt_id=job.id AND q.claim_fence=job.fence AND q.locked_until=job.lease_expires_at
    AND q.source_authority_ref=job.source_authority_ref AND q.source_authority_fence=job.source_authority_fence
    AND q.source_authority_kind=job.source_authority_kind FOR SHARE;
   IF queue_id IS NULL THEN RAISE EXCEPTION 'Original notification queue retired' USING ERRCODE='42501'; END IF;
   SELECT b.* INTO boot FROM security.worker_boot_receipts b WHERE b.id=job.worker_boot_id FOR SHARE;
   SELECT g.* INTO grant_row FROM security.source_authority_grants g WHERE g.id=job.source_authority_ref
    AND g.grant_fence=job.source_authority_fence FOR SHARE;
   expiry:=LEAST(job.lease_expires_at,job.admission_expires_at);
  ELSE
   SELECT a.* INTO sweep FROM security.sweep_claim_receipts a WHERE a.id=(c->>'authorityRef')::uuid
    AND a.fence=c->>'authorityFence' AND a.organization_id=r.organization_id AND a.team_id=r.team_id
    AND a.principal_kind='user' AND a.principal_id=c->>'principalId'
    AND a.subject_version::text=c->>'subjectVersion' AND a.settled_at IS NULL
    AND NOT a.effect_terminal FOR SHARE;
   IF sweep.id IS NULL OR sweep.admission_expires_at IS NULL OR sweep.admission_digest<>sweep.nonce_digest THEN
    RAISE EXCEPTION 'Original notification sweep retired' USING ERRCODE='42501'; END IF;
   SELECT t.id INTO target_id FROM security.sweep_target_refs t WHERE t.id=sweep.target_id
    AND t.organization_id=r.organization_id AND t.team_id=r.team_id AND t.kind=sweep.kind
    AND t.source_variant=sweep.source_variant AND t.target_table=sweep.target_table
    AND t.target_key=sweep.target_key AND t.revision=sweep.target_revision FOR SHARE;
   IF target_id IS NULL THEN RAISE EXCEPTION 'Original notification target retired' USING ERRCODE='42501'; END IF;
   -- @NOTIFICATION_SWEEP_TARGET_LOCKS@
   SELECT b.* INTO boot FROM security.worker_boot_receipts b WHERE b.id=sweep.worker_boot_id FOR SHARE;
   SELECT g.* INTO grant_row FROM security.source_authority_grants g WHERE g.id=sweep.source_authority_ref
    AND g.grant_fence=sweep.source_authority_fence FOR SHARE;
   expiry:=LEAST(sweep.lease_expires_at,sweep.admission_expires_at);
  END IF;
  IF boot.id IS NULL OR boot.revoked_at IS NOT NULL OR grant_row.id IS NULL
   OR grant_row.mode NOT IN ('interactive','configured') OR grant_row.principal_kind<>'user'
   OR grant_row.principal_id IS DISTINCT FROM c->>'principalId'
   OR grant_row.subject_version::text IS DISTINCT FROM c->>'subjectVersion'
   OR grant_row.organization_id<>r.organization_id OR grant_row.team_id<>r.team_id
   OR grant_row.external_org_id IS DISTINCT FROM r.external_org_id
   OR grant_row.external_team_id IS DISTINCT FROM r.external_team_id
   OR grant_row.uoa_subject IS DISTINCT FROM c->>'uoaSubject'
   OR grant_row.uoa_token_version::text IS DISTINCT FROM c->>'uoaTokenVersion'
   OR grant_row.revoked_at IS NOT NULL OR NOT EXISTS(SELECT 1 FROM security.scope_deployments d
    WHERE d.singleton AND d.active AND d.audience=boot.deployment_audience AND d.generation=boot.generation) THEN
   RAISE EXCEPTION 'Original notification source retired' USING ERRCODE='42501'; END IF;
  issuer_expiry:=security.lock_notification_issuer(grant_row.issuing_authority_kind,
   grant_row.issuing_authority_ref,grant_row.issuing_authority_fence,grant_row.authorizer_user_id,
   grant_row.subject_version,r.organization_id,r.team_id);
  IF grant_row.mode='configured' THEN
   source_table:=security.configured_source_table(grant_row.source_kind);
   IF source_table IS NULL THEN RAISE EXCEPTION 'Original configured source refused' USING ERRCODE='42501'; END IF;
   EXECUTE format('SELECT id FROM public.%I WHERE id=$1 AND organization_id=$2 AND team_id=$3
    AND isolation_state=''active'' AND source_authority_generation=$4 AND source_authority_ref=$5
    AND source_authority_fence=$6 FOR SHARE',source_table)
    INTO source_id USING grant_row.source_ref,r.organization_id,r.team_id,grant_row.source_generation,
     grant_row.id,grant_row.grant_fence;
   IF source_id IS NULL THEN RAISE EXCEPTION 'Original configured generation retired' USING ERRCODE='42501'; END IF;
   IF grant_row.source_kind='board_source' THEN
    PERFORM 1 FROM public.board_source_connections p JOIN public.board_sources b ON b.connection_id=p.id
     WHERE b.id=source_id AND p.organization_id=r.organization_id AND p.team_id=r.team_id
      AND p.isolation_state='active' FOR SHARE OF p;
    IF NOT FOUND THEN RAISE EXCEPTION 'Original board connection retired' USING ERRCODE='42501'; END IF;
   END IF;
   source:=security.configured_source_metadata(grant_row.source_kind,grant_row.source_ref);
   IF source IS NULL OR source->>'generation' IS DISTINCT FROM grant_row.source_generation::text
    OR source->>'active' IS DISTINCT FROM 'true' THEN
    RAISE EXCEPTION 'Original configured source inactive' USING ERRCODE='42501'; END IF;
  END IF;
  expiry:=LEAST(expiry,boot.expires_at,COALESCE(grant_row.expires_at,'infinity'::timestamptz),issuer_expiry);
  IF security.source_authority_active(grant_row.id,grant_row.grant_fence,r.organization_id,r.team_id,
   'user',grant_row.principal_id,grant_row.subject_version::text) IS DISTINCT FROM true THEN
   RAISE EXCEPTION 'Original notification grant retired' USING ERRCODE='42501'; END IF;
 ELSE RAISE EXCEPTION 'Original notification author refused' USING ERRCODE='42501'; END IF;
 expiry:=LEAST(expiry,to_timestamp((c->>'expiresAt')::numeric/1000));
 IF expiry IS NULL OR expiry<=clock_timestamp() OR security.auth_family_request_active(c) IS DISTINCT FROM true THEN
  RAISE EXCEPTION 'Original notification author expired' USING ERRCODE='42501'; END IF;
 RETURN expiry;
END $author$;
ALTER FUNCTION security.lock_original_notification_author(uuid,text) OWNER TO nessie_notification_commit_owner;
REVOKE ALL ON FUNCTION security.lock_original_notification_author(uuid,text) FROM PUBLIC;

-- Attention discovery exports only the target of this actual original queue
-- claim. The recipient's separate admission owns every title-bearing read.
GRANT EXECUTE ON FUNCTION security.mcp_original_job_wall_clock(jsonb)
 TO nessie_notification_commit_owner;
CREATE FUNCTION security.original_notification_attention_target() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $attention$
DECLARE s jsonb:=security.require_team_scope(); original_claim security.job_claim_receipts;
 native_payload jsonb; target jsonb;
BEGIN
 IF s->>'authorityKind'<>'job_claim' OR s->>'principalKind'<>'user' THEN
  RAISE EXCEPTION 'Original attention claim required' USING ERRCODE='42501'; END IF;
 SELECT c.* INTO original_claim FROM security.job_claim_receipts c
  WHERE c.id=(s->>'authorityRef')::uuid AND c.fence=s->>'authorityFence'
   AND c.organization_id::text=s->>'organizationId' AND c.team_id::text=s->>'teamId'
   AND c.principal_kind='user' AND c.principal_id=s->>'principalId'
   AND c.subject_version::text=s->>'subjectVersion' AND c.settled_at IS NULL FOR SHARE;
 IF original_claim.id IS NULL THEN
  RAISE EXCEPTION 'Original attention claim retired' USING ERRCODE='42501'; END IF;
 SELECT q.payload INTO native_payload FROM public.queue_jobs q
  WHERE q.id=original_claim.queue_job_id AND q.claim_receipt_id=original_claim.id
   AND q.claim_fence=original_claim.fence AND q.organization_id=original_claim.organization_id
   AND q.team_id=original_claim.team_id AND q.isolation_state='active'
   AND q.data_kind='TEAM_CONTENT_JOB' AND q.status='processing' AND q.topic='attention.dispatch'
   AND q.attempt=original_claim.attempt AND q.locked_until=original_claim.lease_expires_at
   AND q.authorizer_user_id::text=original_claim.principal_id
   AND q.source_authority_ref=original_claim.source_authority_ref
   AND q.source_authority_fence=original_claim.source_authority_fence
   AND q.source_authority_kind=original_claim.source_authority_kind FOR SHARE;
 IF native_payload IS NULL OR jsonb_typeof(native_payload)<>'object'
  OR NOT native_payload ? 'alertId' OR jsonb_typeof(native_payload->'alertId')<>'string'
  OR EXISTS(SELECT 1 FROM jsonb_object_keys(native_payload) k WHERE k<>'alertId') THEN
  RAISE EXCEPTION 'Original attention grammar refused' USING ERRCODE='42501'; END IF;
 SELECT jsonb_build_object('alertId',a.id,'organizationId',a.organization_id,'teamId',a.team_id,'userId',a.user_id)
  INTO target FROM public.user_alerts a WHERE a.id=(native_payload->>'alertId')::uuid
   AND a.organization_id=original_claim.organization_id AND a.team_id=original_claim.team_id
   AND a.isolation_state='active' AND a.read_at IS NULL FOR SHARE;
 PERFORM security.require_team_scope();
 IF security.mcp_original_job_wall_clock(security.verified_team_frame()) IS DISTINCT FROM true THEN
  RAISE EXCEPTION 'Original attention claim expired' USING ERRCODE='42501'; END IF;
 RETURN target;
END $attention$;
ALTER FUNCTION security.original_notification_attention_target() OWNER TO nessie_notification_commit_owner;
REVOKE ALL ON FUNCTION security.original_notification_attention_target() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.original_notification_attention_target() TO nessie_runtime;
