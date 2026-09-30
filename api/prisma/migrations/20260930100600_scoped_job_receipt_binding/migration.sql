-- Persisted queue owner/source and current claim fence never follow a later UI selection.
ALTER TABLE public.queue_jobs ADD COLUMN "authorizer_user_id" uuid;
ALTER TABLE public.queue_jobs ADD COLUMN "source_authority_kind" text;
ALTER TABLE public.queue_jobs ADD COLUMN "source_authority_ref" uuid;
ALTER TABLE public.queue_jobs ADD COLUMN "source_authority_fence" text;
ALTER TABLE public.queue_jobs ADD COLUMN "claim_receipt_id" uuid;
ALTER TABLE public.queue_jobs ADD COLUMN "claim_fence" text;
GRANT SELECT(claim_receipt_id,claim_fence,authorizer_user_id,source_authority_kind,source_authority_ref,source_authority_fence) ON public.queue_jobs TO nessie_scope_verifier;
CREATE OR REPLACE FUNCTION security.scope_authority_active(fields jsonb) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $authority$
DECLARE org_id uuid := (fields->>7)::uuid; team_id uuid := (fields->>8)::uuid;
  principal text := fields->>10; expected_subject_version bigint := (fields->>11)::bigint;
  authority_ref uuid := (fields->>13)::uuid; current_fence text := fields->>14;
BEGIN
  IF NOT EXISTS(SELECT 1 FROM public.teams t JOIN public.organizations o ON o.id=t.organization_id
    WHERE t.id=team_id AND t.organization_id=org_id AND NOT t.system_managed
    AND COALESCE(o.external_org_id,'')=fields->>15 AND COALESCE(t.external_org_id,'')=fields->>15
    AND COALESCE(t.external_team_id,'')=fields->>16) THEN RETURN false; END IF;
  IF fields->>12='human_session' THEN
    RETURN fields->>9='user' AND EXISTS(SELECT 1 FROM public.auth_sessions s JOIN public.users u ON u.id=s.user_id
      WHERE s.id=authority_ref AND s.user_id::text=principal AND s.revoked_at IS NULL
      AND s.selected_organization_id=org_id AND s.selected_team_id=team_id AND s.scope_generation::text=current_fence
      AND u.token_version=expected_subject_version);
  ELSIF fields->>12='agent_credential' THEN
    RETURN fields->>9='user' AND EXISTS(SELECT 1 FROM public.agent_access_credentials c JOIN public.users u ON u.id=c.user_id
      WHERE c.id=authority_ref AND c.organization_id=org_id AND c.team_id=team_id AND c.user_id::text=principal
      AND c.token_version::text=current_fence AND c.token_version=expected_subject_version AND u.token_version=expected_subject_version
      AND c.expires_at>statement_timestamp() AND c.revoked_at IS NULL AND c.isolation_state='active');
  ELSIF fields->>12='voice_credential' THEN
    RETURN fields->>9='user' AND EXISTS(SELECT 1 FROM public.voice_device_credentials c
      JOIN public.users u ON u.id=c.user_id JOIN public.voice_installations i ON i.id=c.installation_id
      JOIN public.auth_sessions s ON s.id::text=c.session_id AND s.user_id=c.user_id
      WHERE c.id=authority_ref AND c.organization_id=org_id AND c.team_id=team_id AND c.user_id::text=principal
      AND i.organization_id=org_id AND i.user_id=c.user_id AND i.revoked_at IS NULL AND s.revoked_at IS NULL
      AND c.token_version::text=current_fence AND c.token_version=expected_subject_version AND u.token_version=expected_subject_version
      AND c.expires_at>statement_timestamp() AND c.revoked_at IS NULL AND c.isolation_state='active');
  ELSIF fields->>12='job_claim' THEN
    -- Original queued owner/authorizer remains pinned across a UI selection change.
    -- A fresh live admission digest is installed only by the fixed dispatch broker.
    RETURN EXISTS(SELECT 1 FROM security.job_claim_receipts c JOIN security.worker_boot_receipts b ON b.id=c.worker_boot_id
      JOIN public.queue_jobs q ON q.id=c.queue_job_id
      WHERE c.id=authority_ref AND c.organization_id=org_id AND c.team_id=team_id
      AND c.principal_kind=fields->>9 AND c.principal_id=principal AND c.subject_version=expected_subject_version
      AND c.fence=current_fence AND c.settled_at IS NULL AND c.lease_expires_at>statement_timestamp()
      AND b.revoked_at IS NULL AND b.expires_at>statement_timestamp()
      AND b.deployment_audience=fields->>2 AND b.purpose='nessie.worker.boot.v1'
      AND q.organization_id=org_id AND q.team_id=team_id AND q.topic=c.job_kind
      AND q.claim_receipt_id=c.id AND q.claim_fence=c.fence AND q.authorizer_user_id::text=c.principal_id
      AND q.source_authority_kind=c.source_authority_kind AND q.source_authority_ref=c.source_authority_ref
      AND q.source_authority_fence=c.source_authority_fence
      AND q.attempt=c.attempt AND q.status='processing' AND q.locked_until>statement_timestamp()
      AND q.data_kind='TEAM_CONTENT_JOB' AND q.isolation_state='active'
      AND (fields->>9<>'user' OR EXISTS(SELECT 1 FROM public.users u WHERE u.id::text=principal AND u.token_version=expected_subject_version)));
  END IF;
  RETURN false;
END $authority$;
ALTER FUNCTION security.scope_authority_active(jsonb) OWNER TO nessie_scope_verifier;
REVOKE ALL ON FUNCTION security.scope_authority_active(jsonb) FROM PUBLIC;

CREATE OR REPLACE FUNCTION security.verified_scope() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $verify$
DECLARE wire text; encoded text; bytes bytea; fields jsonb; key bytea;
  issued_ms bigint; expiry_ms bigint; now_ms bigint; deployment security.scope_deployments;
BEGIN
  wire := current_setting('nessie.scope_assertion',true);
  IF wire IS NULL OR length(wire)>4096 OR wire !~ '^[A-Za-z0-9_-]+\.[0-9a-f]{64}$' THEN RETURN NULL; END IF;
  encoded := translate(split_part(wire,'.',1),'-_','+/');
  bytes := decode(encoded || repeat('=',(4-length(encoded)%4)%4),'base64');
  fields := convert_from(bytes,'UTF8')::jsonb;
  IF jsonb_typeof(fields)<>'array' OR jsonb_array_length(fields)<>21
    OR EXISTS(SELECT 1 FROM jsonb_array_elements(fields) f WHERE jsonb_typeof(f)<>'string' OR length(f#>>'{}')>512)
    OR fields->>0<>'1' OR fields->>1<>'nessie.team-data.transaction.v1'
    OR fields->>9 NOT IN ('user','agent','service') OR fields->>12 NOT IN ('human_session','agent_credential','voice_credential','job_claim')
    OR fields->>20 !~ '^[A-Za-z0-9_.-]{1,64}$' OR fields->>19 !~ '^[0-9a-f-]{36}$' THEN RETURN NULL; END IF;
  SELECT * INTO deployment FROM security.scope_deployments WHERE singleton AND active;
  SELECT k.key_material INTO key FROM security.scope_signing_keys k WHERE k.key_id=fields->>20
    AND k.revoked_at IS NULL AND k.not_before<=statement_timestamp() AND k.expires_at>statement_timestamp();
  IF key IS NULL OR deployment.audience IS NULL
    OR encode(public.hmac(bytes,key,'sha256'),'hex')<>split_part(wire,'.',2)
    OR fields->>2<>deployment.audience OR fields->>3<>current_database()
    OR fields->>3<>deployment.database_name::text OR fields->>4<>deployment.database_oid::text
    OR deployment.database_oid<>(SELECT oid FROM pg_database WHERE datname=current_database())
    OR fields->>5<>pg_backend_pid()::text OR fields->>6<>pg_current_xact_id()::text THEN RETURN NULL; END IF;
  issued_ms := (fields->>17)::bigint; expiry_ms := (fields->>18)::bigint;
  now_ms := floor(extract(epoch FROM statement_timestamp())*1000)::bigint;
  IF issued_ms>now_ms+1000 OR issued_ms<now_ms-30000 OR expiry_ms<=now_ms OR expiry_ms<=issued_ms
    OR expiry_ms-issued_ms>30000 OR NOT security.scope_authority_active(fields) THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('organizationId',fields->>7,'teamId',fields->>8,'principalKind',fields->>9,
    'principalId',fields->>10,'subjectVersion',fields->>11,'authorityKind',fields->>12,
    'authorityRef',fields->>13,'authorityFence',fields->>14,'externalOrganizationId',NULLIF(fields->>15,''),
    'externalTeamId',NULLIF(fields->>16,''),'expiresAt',expiry_ms) ||
    CASE WHEN fields->>12='job_claim' THEN (SELECT jsonb_build_object('queueJobId',c.queue_job_id,'workerBootId',c.worker_boot_id,
      'claimAttempt',c.attempt,'sourceAuthorityKind',c.source_authority_kind,'sourceAuthorityRef',c.source_authority_ref,
      'sourceAuthorityFence',c.source_authority_fence) FROM security.job_claim_receipts c WHERE c.id=(fields->>13)::uuid)
      ELSE '{}'::jsonb END;
EXCEPTION WHEN data_exception OR numeric_value_out_of_range OR invalid_text_representation THEN RETURN NULL;
END $verify$;
ALTER FUNCTION security.verified_scope() OWNER TO nessie_scope_verifier;
REVOKE ALL ON FUNCTION security.verified_scope() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.verified_scope() TO nessie_runtime,nessie_auth_control,nessie_policy_control,
  nessie_dispatch_control,nessie_descriptor_control,nessie_directory_asset_owner,nessie_budget_predicate_owner,
  nessie_auth_broker_owner,nessie_policy_broker_owner,nessie_dispatch_broker_owner,nessie_descriptor_broker_owner,nessie_audit_anchor_owner;

UPDATE security.protected_catalogue r SET definition_digest=security.function_contract_digest(p.oid),
 privilege_digest=encode(public.digest(COALESCE(p.proacl::text,'') || ':' || p.proowner::text,'sha256'),'hex')
 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE r.object_kind='function' AND r.schema_name=n.nspname
 AND r.object_name=p.proname AND r.signature=p.proargtypes::text AND p.proname IN ('verified_scope','scope_authority_active');
SELECT security.record_table_contracts('public',ARRAY['queue_jobs']);
