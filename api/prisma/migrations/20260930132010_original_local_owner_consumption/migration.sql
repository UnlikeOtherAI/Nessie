-- The original opaque challenge can create only a genuinely new no-IdP
-- identity, tenant, Team and session. Historical ownership never feeds this lane.
GRANT EXECUTE ON FUNCTION security.dispatch_exact_input(jsonb,text[]) TO nessie_auth_broker_owner;
CREATE TABLE security.local_bootstrap_birth_receipts (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), challenge_id uuid NOT NULL REFERENCES security.local_bootstrap_challenges(id),
 row_kind text NOT NULL CHECK(row_kind IN ('user','organization','team')), object_id uuid NOT NULL,
 control_nonce uuid NOT NULL REFERENCES security.control_use_receipts(nonce), frame_digest text NOT NULL,
 backend_pid integer NOT NULL, full_xid text NOT NULL, receipt_digest text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(), UNIQUE(challenge_id,row_kind),
 CHECK(frame_digest~'^[0-9a-f]{64}$' AND receipt_digest~'^[0-9a-f]{64}$')
);
ALTER TABLE security.local_bootstrap_birth_receipts OWNER TO nessie_data_owner;
ALTER TABLE security.local_bootstrap_birth_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE security.local_bootstrap_birth_receipts FORCE ROW LEVEL SECURITY;
REVOKE ALL ON security.local_bootstrap_birth_receipts FROM PUBLIC;
GRANT SELECT,INSERT ON security.local_bootstrap_birth_receipts TO nessie_auth_broker_owner;
GRANT SELECT ON security.local_bootstrap_birth_receipts TO nessie_scope_verifier;
CREATE POLICY private_completed_local_birth ON security.local_bootstrap_birth_receipts FOR SELECT
 TO nessie_scope_verifier USING(true);
CREATE POLICY original_local_birth ON security.local_bootstrap_birth_receipts TO nessie_auth_broker_owner
 USING(backend_pid=pg_backend_pid() AND full_xid=pg_current_xact_id()::text
  AND control_nonce::text=security.current_control()->>'nonce')
 WITH CHECK(security.local_bootstrap_birth_row_permitted('local_bootstrap_birth_receipts','INSERT',to_jsonb(local_bootstrap_birth_receipts)));
DO $migration$ BEGIN
 EXECUTE format('CREATE POLICY migration_only ON security.local_bootstrap_birth_receipts TO %I USING(true) WITH CHECK(true)',current_user);
END $migration$;
INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,model_class)
 VALUES('security','local_bootstrap_birth_receipts','table','I');

GRANT INSERT(email,display_name,password_hash) ON public.users TO nessie_auth_broker_owner;
GRANT INSERT(name) ON public.organizations TO nessie_auth_broker_owner;
GRANT INSERT(id,organization_id,user_id,role) ON public.organization_members TO nessie_auth_broker_owner;
CREATE POLICY original_local_owner_birth ON public.users FOR INSERT TO nessie_auth_broker_owner
 WITH CHECK(security.local_bootstrap_birth_row_permitted('users','INSERT',to_jsonb(users))
  AND token_version=0 AND NOT super_admin AND avatar_url IS NULL AND avatar_attachment_id IS NULL
  AND local_avatar_asset_id IS NULL AND pronouns IS NULL AND preferences IS NULL);
CREATE POLICY original_local_org_birth ON public.organizations FOR INSERT TO nessie_auth_broker_owner
 WITH CHECK(security.local_bootstrap_birth_row_permitted('organizations','INSERT',to_jsonb(organizations)));
CREATE POLICY original_local_team_birth ON public.teams FOR INSERT TO nessie_auth_broker_owner
 WITH CHECK(security.local_bootstrap_birth_row_permitted('teams','INSERT',to_jsonb(teams)));
CREATE POLICY original_local_org_member_birth ON public.organization_members FOR INSERT TO nessie_auth_broker_owner
 WITH CHECK(security.local_bootstrap_birth_row_permitted('organization_members','INSERT',to_jsonb(organization_members)));
CREATE POLICY original_local_team_member_birth ON public.team_members FOR INSERT TO nessie_auth_broker_owner
 WITH CHECK(security.local_bootstrap_birth_row_permitted('team_members','INSERT',to_jsonb(team_members)));
CREATE POLICY original_local_session_birth ON public.auth_sessions FOR INSERT TO nessie_auth_broker_owner
 WITH CHECK(security.local_bootstrap_birth_row_permitted('auth_sessions','INSERT',to_jsonb(auth_sessions)));
CREATE POLICY original_local_bootstrap_anchor ON security.audit_v2_anchors FOR INSERT TO nessie_auth_broker_owner
 WITH CHECK(security.local_bootstrap_birth_row_permitted('audit_v2_anchors','INSERT',to_jsonb(audit_v2_anchors)));

CREATE FUNCTION security.capture_original_local_bootstrap_birth() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER VOLATILE SET search_path=pg_catalog,security AS $birth$
DECLARE c security.local_bootstrap_challenges; kind text; receipt security.local_bootstrap_birth_receipts;
BEGIN
 IF current_user<>'nessie_auth_broker_owner' OR security.current_control()->>'operation'<>'auth_bootstrap_local_install'
  THEN RETURN NEW; END IF;
 IF NOT security.local_bootstrap_birth_row_permitted(TG_TABLE_NAME,'INSERT',to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Original local birth refused' USING ERRCODE='42501'; END IF;
 SELECT * INTO c FROM security.local_bootstrap_challenges WHERE use_nonce::text=security.current_control()->>'nonce'
  AND backend_pid=pg_backend_pid() AND full_xid=pg_current_xact_id()::text;
 kind:=CASE TG_TABLE_NAME WHEN 'users' THEN 'user' WHEN 'organizations' THEN 'organization' WHEN 'teams' THEN 'team' END;
 receipt.challenge_id:=c.id;receipt.row_kind:=kind;receipt.object_id:=NEW.id;receipt.control_nonce:=c.use_nonce;
 receipt.frame_digest:=c.consuming_frame_digest;receipt.backend_pid:=pg_backend_pid();receipt.full_xid:=pg_current_xact_id()::text;
 receipt.receipt_digest:=encode(public.digest(jsonb_build_array('nessie.local.actual-birth-receipt.v1',
  c.id,c.token_digest,c.identity_digest,c.new_user_id,c.new_organization_id,c.new_team_id,c.new_session_id,
  receipt.row_kind,receipt.object_id,receipt.control_nonce,receipt.frame_digest,receipt.backend_pid,receipt.full_xid)::text,'sha256'),'hex');
 INSERT INTO security.local_bootstrap_birth_receipts(challenge_id,row_kind,object_id,control_nonce,frame_digest,backend_pid,full_xid,receipt_digest)
 VALUES(receipt.challenge_id,receipt.row_kind,receipt.object_id,receipt.control_nonce,receipt.frame_digest,
  receipt.backend_pid,receipt.full_xid,receipt.receipt_digest);
 UPDATE security.local_bootstrap_challenges SET user_inserted=user_inserted OR kind='user',
  organization_inserted=organization_inserted OR kind='organization',team_inserted=team_inserted OR kind='team' WHERE id=c.id;
 IF kind='team' THEN
  -- A distinct actual-bootstrap genesis namespace; no historical/new-UOA anchor is reused.
  INSERT INTO security.audit_v2_anchors(organization_id,team_id,chain_version,anchor_digest,created_at)
  VALUES(c.new_organization_id,c.new_team_id,2,encode(public.digest(jsonb_build_array(
   'nessie.audit.local-bootstrap-genesis.v1',receipt.receipt_digest,c.new_organization_id,c.new_team_id)::text,'sha256'),'hex'),clock_timestamp());
  UPDATE security.local_bootstrap_challenges SET genesis_installed=true WHERE id=c.id;
 END IF;
 IF NOT security.local_bootstrap_current_source_active() THEN
  RAISE EXCEPTION 'Original local birth retired' USING ERRCODE='42501'; END IF;
 RETURN NEW;
END $birth$;
ALTER FUNCTION security.capture_original_local_bootstrap_birth() OWNER TO nessie_auth_broker_owner;
REVOKE ALL ON FUNCTION security.capture_original_local_bootstrap_birth() FROM PUBLIC;
CREATE TRIGGER original_local_owner_birth AFTER INSERT ON public.users FOR EACH ROW
 EXECUTE FUNCTION security.capture_original_local_bootstrap_birth();
CREATE TRIGGER original_local_org_birth AFTER INSERT ON public.organizations FOR EACH ROW
 EXECUTE FUNCTION security.capture_original_local_bootstrap_birth();
CREATE TRIGGER original_local_team_birth AFTER INSERT ON public.teams FOR EACH ROW
 EXECUTE FUNCTION security.capture_original_local_bootstrap_birth();

CREATE FUNCTION security.guard_original_local_bootstrap_commit() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $commit$
DECLARE c security.local_bootstrap_challenges; readiness security.local_installation_readiness;
BEGIN
 SELECT * INTO c FROM security.local_bootstrap_challenges WHERE id=NEW.challenge_id;
 SELECT * INTO readiness FROM security.local_installation_readiness WHERE id=c.readiness_id;
 IF c.id IS NULL OR c.consumed_at IS NULL OR NOT c.user_inserted OR NOT c.organization_inserted
  OR NOT c.team_inserted OR NOT c.genesis_installed OR readiness.consumed_at IS DISTINCT FROM c.consumed_at
  OR NEW.backend_pid<>pg_backend_pid() OR NEW.full_xid<>pg_current_xact_id()::text OR NEW.control_nonce<>c.use_nonce
  OR NEW.frame_digest<>c.consuming_frame_digest OR NOT security.local_bootstrap_current_source_active()
  OR NOT security.local_bootstrap_origin_guards_complete() THEN
  RAISE EXCEPTION 'Original local owner cannot commit' USING ERRCODE='42501'; END IF;
 RETURN NEW;
END $commit$;
ALTER FUNCTION security.guard_original_local_bootstrap_commit() OWNER TO nessie_auth_broker_owner;
REVOKE ALL ON FUNCTION security.guard_original_local_bootstrap_commit() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER original_local_bootstrap_birth_commit AFTER INSERT ON security.local_bootstrap_birth_receipts
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.guard_original_local_bootstrap_commit();

CREATE FUNCTION security.auth_bootstrap_local_install(input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $consume$
DECLARE control jsonb; c security.local_bootstrap_challenges; readiness security.local_installation_readiness;
 expiry timestamptz; consumed timestamptz;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('nessie:bootstrap-initialization',0));
 control:=security.require_control(input,'auth_bootstrap_local_install','nessie_auth_control');
 PERFORM security.dispatch_exact_input(input,ARRAY['tokenHash','email','displayName','passwordHash','userAgent']);
 IF control->>'kind' IS DISTINCT FROM 'local_install' OR control->>'issuerId' IS DISTINCT FROM 'nessie.local.bootstrap.v1'
  OR input->>'tokenHash' IS DISTINCT FROM control->>'evidenceDigest' OR input->>'tokenHash'!~'^[0-9a-f]{64}$'
  OR control->>'principalId' IS NOT NULL OR control->>'organizationId' IS NOT NULL OR control->>'teamId' IS NOT NULL
  OR NOT security.local_identity_enabled() OR jsonb_typeof(input->'email') IS DISTINCT FROM 'string'
  OR length(input->>'email') NOT BETWEEN 3 AND 320 OR jsonb_typeof(input->'displayName') IS DISTINCT FROM 'string'
  OR length(input->>'displayName') NOT BETWEEN 1 AND 200 OR jsonb_typeof(input->'passwordHash') IS DISTINCT FROM 'string'
  OR input->>'passwordHash'!~'^scrypt\$[0-9a-f]{32}\$[0-9a-f]{128}$'
  OR jsonb_typeof(input->'userAgent') IS DISTINCT FROM 'string' OR length(input->>'userAgent')>512 THEN
  RAISE EXCEPTION 'Original local owner input refused' USING ERRCODE='42501'; END IF;
 SELECT * INTO readiness FROM security.local_installation_readiness WHERE singleton FOR UPDATE;
 SELECT * INTO c FROM security.local_bootstrap_challenges WHERE token_digest=input->>'tokenHash' FOR UPDATE;
 IF c.id IS NULL OR c.readiness_id IS DISTINCT FROM readiness.id OR c.consumed_at IS NOT NULL OR c.use_nonce IS NOT NULL
  OR c.expires_at<=clock_timestamp() OR NOT security.local_readiness_active()
  OR NOT security.local_bootstrap_original_boot_active(c.original_boot_control)
  OR NOT security.local_bootstrap_origin_guards_complete() THEN
  RAISE EXCEPTION 'Original local owner challenge refused' USING ERRCODE='42501'; END IF;
 UPDATE security.local_bootstrap_challenges SET use_nonce=(control->>'nonce')::uuid,consuming_control=control,
  consuming_frame_digest=encode(public.digest(current_setting('nessie.control_assertion',true),'sha256'),'hex'),
  new_user_id=gen_random_uuid(),new_organization_id=gen_random_uuid(),new_team_id=gen_random_uuid(),new_session_id=gen_random_uuid(),
  identity_digest=encode(public.digest(jsonb_build_array(input->>'email',input->>'displayName',input->>'passwordHash')::text,'sha256'),'hex'),
  user_agent_digest=encode(public.digest(input->>'userAgent','sha256'),'hex'),backend_pid=pg_backend_pid(),full_xid=pg_current_xact_id()::text
  WHERE id=c.id RETURNING * INTO c;
 PERFORM security.lock_original_local_bootstrap_sequences();
 IF NOT security.local_bootstrap_current_source_active() THEN
  RAISE EXCEPTION 'Original local setup source retired' USING ERRCODE='42501'; END IF;
 INSERT INTO public.users(id,email,display_name,password_hash,updated_at)
 VALUES(c.new_user_id,input->>'email',input->>'displayName',input->>'passwordHash',clock_timestamp());
 INSERT INTO public.organizations(id,name,updated_at) VALUES(c.new_organization_id,'Nessie',clock_timestamp());
 INSERT INTO public.teams(id,organization_id,name,updated_at)
 VALUES(c.new_team_id,c.new_organization_id,'Nessie',clock_timestamp());
 INSERT INTO public.organization_members(id,organization_id,user_id,role)
 VALUES(gen_random_uuid(),c.new_organization_id,c.new_user_id,'owner');
 INSERT INTO public.team_members(id,team_id,user_id,role) VALUES(gen_random_uuid(),c.new_team_id,c.new_user_id,'admin');
 INSERT INTO public.auth_sessions(id,user_id,user_agent,selected_organization_id,selected_team_id,scope_generation,last_seen_at)
 VALUES(c.new_session_id,c.new_user_id,NULLIF(input->>'userAgent',''),c.new_organization_id,c.new_team_id,0,clock_timestamp());
 expiry:=clock_timestamp()+interval '30 days';
 INSERT INTO security.session_authority_bindings(session_id,scope_generation,principal_id,subject_version,organization_id,team_id,
  provider_id,evidence_digest,expires_at) VALUES(c.new_session_id,0,c.new_user_id,0,c.new_organization_id,c.new_team_id,
  'local-bootstrap',control->>'evidenceDigest',expiry);
 INSERT INTO security.local_login_routes(principal_id,organization_id,team_id,source_kind,source_receipt_id,source_digest)
 VALUES(c.new_user_id,c.new_organization_id,c.new_team_id,'original_bootstrap',c.id,
  encode(public.digest(jsonb_build_array('nessie.local.original-login-route.v1',c.id,c.identity_digest,c.new_user_id,
   c.new_organization_id,c.new_team_id,c.new_session_id,c.consuming_frame_digest)::text,'sha256'),'hex'));
 IF NOT security.local_bootstrap_current_source_active() THEN
  RAISE EXCEPTION 'Original local owner source retired' USING ERRCODE='42501'; END IF;
 consumed:=clock_timestamp();
 UPDATE security.local_bootstrap_challenges SET consumed_at=consumed WHERE id=c.id;
 UPDATE security.local_installation_readiness SET consumed_at=consumed,created_user_id=c.new_user_id,
  created_organization_id=c.new_organization_id,created_team_id=c.new_team_id,created_session_id=c.new_session_id WHERE singleton;
 IF NOT security.local_bootstrap_current_source_active() THEN
  RAISE EXCEPTION 'Original local owner source cannot finish' USING ERRCODE='42501'; END IF;
 RETURN jsonb_build_object('organizationId',c.new_organization_id,'teamId',c.new_team_id,'principalKind','user',
  'principalId',c.new_user_id,'subjectVersion','0','authorityKind','human_session','authorityRef',c.new_session_id,
  'authorityFence','0','evidenceDigest',control->>'evidenceDigest','externalOrganizationId',NULL,'externalTeamId',NULL,
  'uoaSubject',NULL,'uoaTokenVersion',NULL,'localOrganizationRole','owner','localTeamRole','admin',
  'sourceMode','interactive',
  'expiresAt',floor(extract(epoch FROM expiry)*1000)::bigint);
END $consume$;
ALTER FUNCTION security.auth_bootstrap_local_install(jsonb) OWNER TO nessie_auth_broker_owner;
REVOKE ALL ON FUNCTION security.auth_bootstrap_local_install(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.auth_bootstrap_local_install(jsonb) TO nessie_auth_control;

-- Completed installation is retained lineage, not an everlasting old BOOT or
-- SID admission. Every operational caller still proves its own current BOOT.
GRANT SELECT(organization_id,team_id,chain_version,anchor_digest) ON security.audit_v2_anchors TO nessie_scope_verifier;
CREATE POLICY private_completed_local_anchor ON security.audit_v2_anchors FOR SELECT TO nessie_scope_verifier USING(true);
CREATE FUNCTION security.local_bootstrap_operational_ready() RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $installed$
DECLARE control jsonb:=security.current_control(); local_mode boolean;
 readiness security.local_installation_readiness; challenge security.local_bootstrap_challenges;
 birth security.local_bootstrap_birth_receipts; kind text; expected_object_id uuid; expected text; team_receipt text;
BEGIN
 IF control IS NULL OR control->>'kind' IS DISTINCT FROM 'worker_boot' OR control->>'issuerId' IS DISTINCT FROM 'dispatch'
  OR control->>'organizationId' IS NOT NULL OR control->>'teamId' IS NOT NULL OR control->>'subjectVersion' IS NOT NULL
  OR control->>'externalOrganizationId' IS NOT NULL OR control->>'externalTeamId' IS NOT NULL
  OR control->>'uoaSubject' IS NOT NULL OR (control->>'expiresAt')::bigint<=floor(extract(epoch FROM clock_timestamp())*1000)::bigint
  OR NOT EXISTS(SELECT 1 FROM security.worker_boot_receipts b JOIN security.scope_deployments d
   ON d.singleton AND d.active AND d.audience=b.deployment_audience AND d.generation=b.generation
   WHERE b.id::text=control->>'authorityRef' AND b.generation::text=control->>'authorityFence'
    AND b.boot_digest=control->>'evidenceDigest'
    AND b.worker_identity_digest=encode(public.digest(control->>'principalId','sha256'),'hex')
    AND b.revoked_at IS NULL AND b.expires_at>clock_timestamp()) THEN RETURN false; END IF;
 SELECT i.local_identity_enabled INTO local_mode FROM security.authentication_installation i WHERE i.singleton;
 IF local_mode IS NULL THEN RETURN false; END IF;
 IF NOT local_mode THEN RETURN true; END IF; -- Actual offline IdP installation mode, never an environment flag.
 SELECT * INTO readiness FROM security.local_installation_readiness WHERE singleton;
 IF readiness.id IS NULL OR readiness.invalidated_at IS NOT NULL OR readiness.consumed_at IS NULL
  OR readiness.created_user_id IS NULL OR readiness.created_organization_id IS NULL
  OR readiness.created_team_id IS NULL OR readiness.created_session_id IS NULL THEN RETURN false; END IF;
 SELECT * INTO challenge FROM security.local_bootstrap_challenges c WHERE c.readiness_id=readiness.id
  AND c.consumed_at=readiness.consumed_at AND c.user_inserted AND c.organization_inserted AND c.team_inserted
  AND c.genesis_installed AND c.new_user_id=readiness.created_user_id AND c.new_organization_id=readiness.created_organization_id
  AND c.new_team_id=readiness.created_team_id AND c.new_session_id=readiness.created_session_id;
 IF challenge.id IS NULL OR challenge.use_nonce IS NULL OR challenge.consuming_frame_digest IS NULL
  OR challenge.consuming_control->>'kind' IS DISTINCT FROM 'local_install'
  OR challenge.consuming_control->>'issuerId' IS DISTINCT FROM 'nessie.local.bootstrap.v1'
  OR challenge.consuming_control->>'operation' IS DISTINCT FROM 'auth_bootstrap_local_install'
  OR challenge.consuming_control->>'nonce' IS DISTINCT FROM challenge.use_nonce::text
  OR challenge.consuming_control->>'evidenceDigest' IS DISTINCT FROM challenge.token_digest
  OR (challenge.consuming_control->>'expiresAt')::bigint<=floor(extract(epoch FROM challenge.consumed_at)*1000)::bigint
  OR challenge.original_boot_control->>'kind' IS DISTINCT FROM 'worker_boot'
  OR challenge.original_boot_control->>'issuerId' IS DISTINCT FROM 'dispatch'
  OR challenge.original_boot_control->>'authorityRef' IS DISTINCT FROM challenge.issuing_boot_id::text
  OR challenge.original_boot_control->>'authorityFence' IS DISTINCT FROM challenge.issuing_boot_generation::text
  THEN RETURN false; END IF;
 FOREACH kind IN ARRAY ARRAY['user','organization','team'] LOOP
  expected_object_id:=CASE kind WHEN 'user' THEN challenge.new_user_id WHEN 'organization' THEN challenge.new_organization_id
   WHEN 'team' THEN challenge.new_team_id END;
  SELECT * INTO birth FROM security.local_bootstrap_birth_receipts p WHERE p.challenge_id=challenge.id AND p.row_kind=kind
   AND p.object_id=expected_object_id AND p.control_nonce=challenge.use_nonce AND p.frame_digest=challenge.consuming_frame_digest
   AND p.backend_pid=challenge.backend_pid AND p.full_xid=challenge.full_xid;
  IF birth.id IS NULL THEN RETURN false; END IF;
  expected:=encode(public.digest(jsonb_build_array('nessie.local.actual-birth-receipt.v1',challenge.id,challenge.token_digest,
   challenge.identity_digest,challenge.new_user_id,challenge.new_organization_id,challenge.new_team_id,challenge.new_session_id,
   birth.row_kind,birth.object_id,birth.control_nonce,birth.frame_digest,birth.backend_pid,birth.full_xid)::text,'sha256'),'hex');
  IF birth.receipt_digest IS DISTINCT FROM expected THEN RETURN false; END IF;
  IF kind='team' THEN team_receipt:=birth.receipt_digest; END IF;
 END LOOP;
 RETURN EXISTS(SELECT 1 FROM security.audit_v2_anchors a WHERE a.organization_id=challenge.new_organization_id
  AND a.team_id=challenge.new_team_id AND a.chain_version=2 AND a.anchor_digest=encode(public.digest(jsonb_build_array(
   'nessie.audit.local-bootstrap-genesis.v1',team_receipt,challenge.new_organization_id,challenge.new_team_id)::text,'sha256'),'hex'));
EXCEPTION WHEN data_exception OR invalid_text_representation THEN RETURN false;
END $installed$;
ALTER FUNCTION security.local_bootstrap_operational_ready() OWNER TO nessie_scope_verifier;
REVOKE ALL ON FUNCTION security.local_bootstrap_operational_ready() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.local_bootstrap_operational_ready() TO nessie_auth_broker_owner,nessie_descriptor_broker_owner;

ALTER FUNCTION security.auth_begin_purpose_capability(jsonb) RENAME TO auth_begin_purpose_capability_before_local_phase;
REVOKE EXECUTE ON FUNCTION security.auth_begin_purpose_capability_before_local_phase(jsonb) FROM nessie_auth_control;
CREATE FUNCTION security.auth_begin_purpose_capability(input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $phase$
DECLARE control jsonb; readiness security.local_installation_readiness; phase text;
BEGIN
 IF input->>'purpose' IS NULL OR input->>'purpose' NOT IN ('local_installation_phase','operational_installation_state') THEN
  RETURN security.auth_begin_purpose_capability_before_local_phase(input); END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('nessie:bootstrap-initialization',0));
 control:=security.require_control(input,'auth_begin_purpose_capability','nessie_auth_control');
 PERFORM security.dispatch_exact_input(input,ARRAY['purpose']);
 IF NOT security.local_bootstrap_original_boot_active(control)
  OR (control->>'expiresAt')::bigint<=floor(extract(epoch FROM clock_timestamp())*1000)::bigint THEN
  RAISE EXCEPTION 'Original local process phase refused' USING ERRCODE='42501'; END IF;
 INSERT INTO security.local_bootstrap_producer_receipts(nonce,original_control,frame_digest,backend_pid,full_xid)
 VALUES((control->>'nonce')::uuid,control,encode(public.digest(current_setting('nessie.control_assertion',true),'sha256'),'hex'),
  pg_backend_pid(),pg_current_xact_id()::text);
 IF input->>'purpose'='operational_installation_state' THEN
  IF NOT security.local_bootstrap_original_boot_active(control)
   OR (control->>'expiresAt')::bigint<=floor(extract(epoch FROM clock_timestamp())*1000)::bigint THEN
   RAISE EXCEPTION 'Original operational installation source retired' USING ERRCODE='42501'; END IF;
  RETURN jsonb_build_object('ready',security.local_bootstrap_operational_ready());
 END IF;
 SELECT * INTO readiness FROM security.local_installation_readiness WHERE singleton FOR UPDATE;
 phase:=CASE WHEN readiness.id IS NULL THEN 'unprepared' WHEN readiness.invalidated_at IS NOT NULL THEN 'invalidated'
  WHEN readiness.consumed_at IS NOT NULL AND security.local_bootstrap_operational_ready() THEN 'installed'
  WHEN security.local_readiness_active() AND security.local_bootstrap_origin_guards_complete() THEN 'setup'
  ELSE 'invalidated' END;
 IF NOT security.local_bootstrap_original_boot_active(control) THEN
  RAISE EXCEPTION 'Original local process phase retired' USING ERRCODE='42501'; END IF;
 RETURN jsonb_build_object('phase',phase);
END $phase$;
ALTER FUNCTION security.auth_begin_purpose_capability(jsonb) OWNER TO nessie_auth_broker_owner;
REVOKE ALL ON FUNCTION security.auth_begin_purpose_capability(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.auth_begin_purpose_capability(jsonb) TO nessie_auth_control;

INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,signature,definition_digest,privilege_digest)
 SELECT 'security',p.proname,'function',p.proargtypes::text,security.function_contract_digest(p.oid),
  encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex') FROM pg_proc p
 JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security' AND p.proname IN
 ('capture_original_local_bootstrap_birth','guard_original_local_bootstrap_commit','auth_bootstrap_local_install',
  'auth_begin_purpose_capability','auth_begin_purpose_capability_before_local_phase',
  'local_bootstrap_operational_ready','dispatch_exact_input')
 ON CONFLICT(schema_name,object_name,object_kind,signature) DO UPDATE
 SET definition_digest=EXCLUDED.definition_digest,privilege_digest=EXCLUDED.privilege_digest;
SELECT security.record_table_contracts('public',ARRAY['users','organizations','teams','organization_members','team_members','auth_sessions']);
SELECT security.record_table_contracts('security',ARRAY['local_bootstrap_birth_receipts','audit_v2_anchors']);
