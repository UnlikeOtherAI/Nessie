-- Permanent minted-reference provenance; a deleted opaque ref cannot be reused.
ALTER TABLE public.mcp_oauth_secret ADD COLUMN credential_mint_id uuid, ADD COLUMN credential_epoch uuid;
CREATE TABLE security.mcp_credential_origins (
 ref text PRIMARY KEY, mint_id uuid NOT NULL UNIQUE, organization_id uuid NOT NULL, team_id uuid NOT NULL,
 owner_user_id uuid NOT NULL, original_authority_kind text NOT NULL, original_authority_ref uuid NOT NULL,
 original_authority_fence text NOT NULL, subject_version bigint NOT NULL,
 source_authority_ref uuid, source_authority_fence text, source_kind text, source_ref uuid, source_generation bigint,
 uoa_subject text, uoa_token_version bigint, created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE security.mcp_credential_use_receipts (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid NOT NULL, team_id uuid NOT NULL,
 effective_user_id uuid NOT NULL, original_authority_kind text NOT NULL, original_authority_ref uuid NOT NULL,
 original_authority_fence text NOT NULL, subject_version bigint NOT NULL,
 source_authority_ref uuid, source_authority_fence text, source_kind text, source_ref uuid, source_generation bigint,
 uoa_subject text, uoa_token_version bigint, instance_id uuid NOT NULL, credential_ref text NOT NULL,
 credential_mint_id uuid NOT NULL, credential_epoch uuid NOT NULL, credential_owner_id uuid NOT NULL,
 credential_audience text NOT NULL, credential_placement_id uuid, selection_kind text NOT NULL, selection_id uuid,
 trigger_id uuid, trigger_authority_ref uuid, trigger_authority_fence text, trigger_generation bigint,
 trigger_health_revision integer, execution_run_id uuid, execution_token_digest text, issued_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 expires_at timestamptz NOT NULL, CHECK(selection_kind IN ('user_override','principal_override','instance_default'))
);
DO $private$
DECLARE table_name text;
BEGIN
 FOREACH table_name IN ARRAY ARRAY['mcp_credential_origins','mcp_credential_use_receipts'] LOOP
  EXECUTE format('ALTER TABLE security.%I OWNER TO nessie_data_owner',table_name);
  EXECUTE format('ALTER TABLE security.%I ENABLE ROW LEVEL SECURITY',table_name);
  EXECUTE format('ALTER TABLE security.%I FORCE ROW LEVEL SECURITY',table_name);
  EXECUTE format('REVOKE ALL ON security.%I FROM PUBLIC',table_name);
  EXECUTE format('GRANT SELECT,INSERT ON security.%I TO nessie_reference_guard_owner',table_name);
  EXECUTE format('CREATE POLICY fixed_original_metadata ON security.%I TO nessie_reference_guard_owner USING(true) WITH CHECK(true)',table_name);
  INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,model_class)
   VALUES('security',table_name,'table','PRIVATE_AUTHORITY');
 END LOOP;
END $private$;
GRANT SELECT(id,organization_id,team_id,principal_kind,principal_id,subject_version,authorizer_user_id,mode,
 source_kind,source_ref,source_generation,grant_fence,issuing_authority_kind,issuing_authority_ref,issuing_authority_fence,
 uoa_subject,uoa_token_version,expires_at,revoked_at) ON security.source_authority_grants TO nessie_reference_guard_owner;
CREATE POLICY original_mcp_source_metadata ON security.source_authority_grants FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT EXECUTE ON FUNCTION security.source_authority_active(uuid,text,uuid,uuid,text,text,text)
 TO nessie_reference_guard_owner;
GRANT SELECT(credential_mint_id,credential_epoch) ON public.mcp_oauth_secret TO nessie_reference_guard_owner;
GRANT SELECT(id,organization_id,team_id,isolation_state,instance_id,principal_type,principal_id,credential_ref)
 ON public.mcp_server_credential_overrides TO nessie_reference_guard_owner;
GRANT SELECT(id,organization_id,team_id,isolation_state,agent_id,target_channel_id,scope_project_id,source_authority_ref,
 source_authority_fence,source_authority_generation,health_revision,status,enabled)
 ON public.agent_triggers TO nessie_reference_guard_owner;
GRANT SELECT(id,project_id) ON public.channels TO nessie_reference_guard_owner;
CREATE POLICY original_mcp_selection_metadata ON public.mcp_server_credential_overrides FOR SELECT
 TO nessie_reference_guard_owner USING(true);

CREATE FUNCTION security.mcp_original_use_source() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $source$
DECLARE s jsonb:=security.require_team_scope(); b jsonb; g record;
BEGIN
 IF s->>'principalKind'<>'user' OR (s->>'expiresAt')::bigint<=extract(epoch FROM clock_timestamp())*1000
  OR s->>'authorityKind' NOT IN ('human_session','job_claim') THEN
  RAISE EXCEPTION 'Original human MCP source required' USING ERRCODE='42501'; END IF;
 IF s->>'authorityKind'='human_session' THEN
  b:=security.session_source_metadata(s);
  IF b IS NULL OR (b->>'expires_at')::timestamptz<=clock_timestamp() THEN
   RAISE EXCEPTION 'Original MCP session expired' USING ERRCODE='42501'; END IF;
  RETURN s||jsonb_build_object('uoaSubject',b->>'uoa_subject','uoaTokenVersion',b->>'uoa_token_version');
 END IF;
 IF NOT security.mcp_original_job_wall_clock(security.verified_team_frame()) THEN
  RAISE EXCEPTION 'Original MCP job lifetime refused' USING ERRCODE='42501'; END IF;
 SELECT id,mode,source_kind,source_ref,source_generation,grant_fence,uoa_subject,uoa_token_version INTO g
 FROM security.source_authority_grants WHERE id=(s->>'sourceAuthorityRef')::uuid
  AND grant_fence=s->>'sourceAuthorityFence' AND organization_id::text=s->>'organizationId'
  AND team_id::text=s->>'teamId' AND principal_kind='user' AND principal_id=s->>'principalId'
  AND authorizer_user_id::text=s->>'principalId' AND subject_version::text=s->>'subjectVersion'
  AND mode<>'mechanical' AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at>clock_timestamp());
 IF g.id IS NULL OR NOT security.source_authority_active(g.id,g.grant_fence,(s->>'organizationId')::uuid,
  (s->>'teamId')::uuid,'user',s->>'principalId',s->>'subjectVersion') THEN
  RAISE EXCEPTION 'Original MCP execution source refused' USING ERRCODE='42501'; END IF;
 RETURN s||jsonb_build_object('sourceKind',g.source_kind,'sourceRef',g.source_ref,'sourceGeneration',g.source_generation,
  'uoaSubject',g.uoa_subject,'uoaTokenVersion',g.uoa_token_version);
END $source$;

CREATE FUNCTION security.capture_mcp_credential_generation() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $mint$
DECLARE s jsonb;
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF TG_OP='UPDATE' THEN
  IF NEW.credential_mint_id IS DISTINCT FROM OLD.credential_mint_id
   OR NEW.credential_epoch IS DISTINCT FROM OLD.credential_epoch THEN
   RAISE EXCEPTION 'MCP mint and epoch are server owned' USING ERRCODE='23514'; END IF;
  IF NEW.ciphertext IS NOT DISTINCT FROM OLD.ciphertext AND NEW.iv IS NOT DISTINCT FROM OLD.iv
   AND NEW.auth_tag IS NOT DISTINCT FROM OLD.auth_tag THEN RETURN NEW; END IF;
 END IF;
 s:=security.mcp_original_use_source();
 PERFORM pg_advisory_xact_lock(hashtextextended('nessie.parent.metadata.v1:'||
  (s->>'organizationId')||':'||(s->>'teamId'),2300));
 s:=security.mcp_original_use_source();
 IF TG_OP='UPDATE' THEN
   IF OLD.owner_user_id::text IS DISTINCT FROM s->>'principalId' OR OLD.credential_mint_id IS NULL THEN
    RAISE EXCEPTION 'Original credential writer required' USING ERRCODE='42501'; END IF;
  NEW.credential_epoch:=gen_random_uuid();
  RETURN NEW;
 END IF;
 s:=security.mcp_original_use_source();
 IF NEW.owner_user_id::text IS DISTINCT FROM s->>'principalId'
  OR NEW.credential_mint_id IS NOT NULL OR NEW.credential_epoch IS NOT NULL THEN
  RAISE EXCEPTION 'Original credential mint refused' USING ERRCODE='42501'; END IF;
 NEW.credential_mint_id:=gen_random_uuid(); NEW.credential_epoch:=gen_random_uuid();
 INSERT INTO security.mcp_credential_origins(ref,mint_id,organization_id,team_id,owner_user_id,
  original_authority_kind,original_authority_ref,original_authority_fence,subject_version,
  source_authority_ref,source_authority_fence,source_kind,source_ref,source_generation,uoa_subject,uoa_token_version)
 VALUES(NEW.ref,NEW.credential_mint_id,NEW.organization_id,NEW.team_id,NEW.owner_user_id,
  s->>'authorityKind',(s->>'authorityRef')::uuid,s->>'authorityFence',(s->>'subjectVersion')::bigint,
  (s->>'sourceAuthorityRef')::uuid,s->>'sourceAuthorityFence',s->>'sourceKind',(s->>'sourceRef')::uuid,
  (s->>'sourceGeneration')::bigint,s->>'uoaSubject',(s->>'uoaTokenVersion')::bigint);
 RETURN NEW;
END $mint$;
CREATE TRIGGER isolation_025_original_credential_generation BEFORE INSERT OR UPDATE ON public.mcp_oauth_secret
 FOR EACH ROW EXECUTE FUNCTION security.capture_mcp_credential_generation();
-- A historical unproved reference is closed even to its claimed owner. A new
-- mint is captured before the INSERT policy is checked; no caller flag admits it.
CREATE FUNCTION security.mcp_original_mint_visible(target_ref text,mint uuid,epoch uuid,org uuid,team uuid,owner_id uuid)
RETURNS boolean LANGUAGE sql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $visible$
 SELECT epoch IS NOT NULL AND EXISTS(SELECT 1 FROM security.mcp_credential_origins o
  WHERE o.ref=target_ref AND o.mint_id=mint AND o.organization_id=org AND o.team_id=team AND o.owner_user_id=owner_id
   AND org::text=security.verified_scope()->>'organizationId' AND team::text=security.verified_scope()->>'teamId'
   AND security.verified_scope()->>'principalKind'='user'
   AND (security.verified_scope()->>'authorityKind'<>'job_claim'
     OR security.mcp_original_job_wall_clock(security.verified_team_frame()))
   AND (owner_id::text=security.verified_scope()->>'principalId' OR security.mcp_secret_visible(target_ref))
   AND (security.verified_scope()->>'expiresAt')::bigint>extract(epoch FROM clock_timestamp())*1000)
$visible$;
CREATE POLICY mcp_original_mint_proof ON public.mcp_oauth_secret AS RESTRICTIVE TO nessie_runtime
 USING(security.mcp_original_mint_visible(ref,credential_mint_id,credential_epoch,organization_id,team_id,owner_user_id))
 WITH CHECK(security.mcp_original_mint_visible(
  ref,credential_mint_id,credential_epoch,organization_id,team_id,owner_user_id));
INSERT INTO security.quarantine_entries(table_name,row_locator,reason_code)
 SELECT 'mcp_oauth_secret',jsonb_build_object('ref',ref),'MCP_ORIGINAL_MINT_UNPROVEN'
 FROM public.mcp_oauth_secret WHERE credential_mint_id IS NULL OR credential_epoch IS NULL;
