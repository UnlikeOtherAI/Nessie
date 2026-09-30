-- Only an actual fixed AUTH INSERT creates an empty-Team genesis. Existing
-- Teams and offline/historical rows retain their independent1800 checkpoint.
CREATE TABLE security.new_team_audit_receipts (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid NOT NULL, team_id uuid NOT NULL UNIQUE,
 external_org_id text, external_team_id text,
 source_mode text NOT NULL CHECK(source_mode IN ('uoa_exchange','uoa_creation','local_creation')),
 control_nonce uuid NOT NULL UNIQUE, captured_control jsonb NOT NULL,
 creation_intent_id uuid, creation_intent_fence text, original_binding_digest text,
 backend_pid integer NOT NULL, full_xid text NOT NULL, expires_at timestamptz NOT NULL,
 receipt_digest text NOT NULL CHECK(receipt_digest~'^[0-9a-f]{64}$'),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(), consumed_at timestamptz,
 FOREIGN KEY(organization_id,team_id) REFERENCES public.teams(organization_id,id),
 CHECK((external_org_id IS NULL)=(external_team_id IS NULL)),
 CHECK((source_mode='uoa_exchange' AND creation_intent_id IS NULL AND creation_intent_fence IS NULL
   AND original_binding_digest IS NULL AND external_org_id IS NOT NULL)
  OR (source_mode IN ('uoa_creation','local_creation') AND creation_intent_id IS NOT NULL
   AND creation_intent_fence~'^[0-9a-f]{64}$' AND original_binding_digest~'^[0-9a-f]{64}$'
   AND (source_mode='local_creation')=(external_org_id IS NULL))),
 CHECK(expires_at>created_at), CHECK(consumed_at IS NULL OR consumed_at>=created_at)
);
ALTER TABLE security.new_team_audit_receipts OWNER TO nessie_data_owner;
ALTER TABLE security.new_team_audit_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE security.new_team_audit_receipts FORCE ROW LEVEL SECURITY;
REVOKE ALL ON security.new_team_audit_receipts FROM PUBLIC;
GRANT SELECT,INSERT ON security.new_team_audit_receipts TO nessie_auth_broker_owner;
GRANT UPDATE(consumed_at) ON security.new_team_audit_receipts TO nessie_auth_broker_owner;
GRANT SELECT ON security.new_team_audit_receipts TO nessie_scope_verifier;
CREATE POLICY current_new_team_receipt ON security.new_team_audit_receipts
 TO nessie_auth_broker_owner,nessie_scope_verifier
 USING(backend_pid=pg_backend_pid() AND full_xid=pg_current_xact_id()::text
  AND control_nonce::text=security.current_control()->>'nonce')
 WITH CHECK(backend_pid=pg_backend_pid() AND full_xid=pg_current_xact_id()::text
  AND control_nonce::text=security.current_control()->>'nonce');
INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,model_class)
 VALUES('security','new_team_audit_receipts','table','I');

GRANT SELECT ON security.team_creation_intents TO nessie_scope_verifier;
CREATE POLICY current_genesis_creation_intent ON security.team_creation_intents FOR SELECT TO nessie_scope_verifier
 USING(use_nonce::text=security.current_control()->>'nonce');

-- FOR SHARE evaluates UPDATE USING. This branch admits only the captured
-- original human row lock; WITH CHECK(false) permits no session mutation.
CREATE POLICY genesis_original_session_lock ON public.auth_sessions FOR UPDATE TO nessie_auth_broker_owner
 USING(security.current_control()->>'operation'='auth_begin_purpose_capability'
  AND EXISTS(SELECT 1 FROM security.team_creation_intents i
   WHERE i.use_nonce::text=security.current_control()->>'nonce' AND i.created_team_id IS NOT NULL
    AND i.consumed_at IS NULL AND i.expires_at>clock_timestamp()
    AND i.original_binding->>'session_id'=auth_sessions.id::text
    AND i.original_binding->>'principal_id'=auth_sessions.user_id::text
    AND i.original_binding->>'scope_generation'=auth_sessions.scope_generation::text
    AND i.original_binding->>'organization_id'=auth_sessions.selected_organization_id::text
    AND i.original_binding->>'team_id'=auth_sessions.selected_team_id::text
    AND security.auth_original_personal_binding(i.original_control)->>'session_id'=auth_sessions.id::text))
 WITH CHECK(false);

CREATE FUNCTION security.new_team_audit_receipt_digest(receipt security.new_team_audit_receipts) RETURNS text
LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog,security AS $digest$
 SELECT encode(public.digest(jsonb_build_object('version','nessie.audit.new-team-receipt.v1',
  'id',receipt.id,'organizationId',receipt.organization_id,'teamId',receipt.team_id,
  'externalOrganizationId',receipt.external_org_id,'externalTeamId',receipt.external_team_id,
  'sourceMode',receipt.source_mode,'controlNonce',receipt.control_nonce,'control',receipt.captured_control,
  'creationIntentId',receipt.creation_intent_id,'creationIntentFence',receipt.creation_intent_fence,
  'originalBindingDigest',receipt.original_binding_digest,'backendPid',receipt.backend_pid,'fullXid',receipt.full_xid,
  'expiryMicroseconds',floor(extract(epoch FROM receipt.expires_at)*1000000)::text)::text,'sha256'),'hex')
$digest$;
ALTER FUNCTION security.new_team_audit_receipt_digest(security.new_team_audit_receipts) OWNER TO nessie_auth_broker_owner;
REVOKE ALL ON FUNCTION security.new_team_audit_receipt_digest(security.new_team_audit_receipts) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.new_team_audit_receipt_digest(security.new_team_audit_receipts) TO nessie_scope_verifier;

CREATE FUNCTION security.auth_new_team_audit_source_active(receipt_id uuid) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,security AS $source$
DECLARE receipt security.new_team_audit_receipts; control jsonb:=security.current_control();
 intent security.team_creation_intents; binding jsonb; roles jsonb;
BEGIN
 SELECT r.* INTO receipt FROM security.new_team_audit_receipts r WHERE r.id=receipt_id;
 IF control IS NULL OR receipt.id IS NULL OR receipt.backend_pid<>pg_backend_pid()
  OR receipt.full_xid<>pg_current_xact_id()::text OR receipt.control_nonce::text IS DISTINCT FROM control->>'nonce'
  OR receipt.captured_control IS DISTINCT FROM control OR receipt.expires_at<=clock_timestamp()
  OR to_timestamp((control->>'expiresAt')::numeric/1000)<=clock_timestamp()
  OR receipt.receipt_digest IS DISTINCT FROM security.new_team_audit_receipt_digest(receipt)
  OR NOT EXISTS(SELECT 1 FROM public.teams t JOIN public.organizations o ON o.id=t.organization_id
   WHERE t.id=receipt.team_id AND t.organization_id=receipt.organization_id AND NOT t.system_managed
    AND t.external_org_id IS NOT DISTINCT FROM receipt.external_org_id
    AND t.external_team_id IS NOT DISTINCT FROM receipt.external_team_id
    AND o.external_org_id IS NOT DISTINCT FROM receipt.external_org_id) THEN RETURN false; END IF;
 IF receipt.source_mode='uoa_exchange' THEN
  RETURN control->>'operation'='auth_bind_verified_team' AND control->>'kind'='verified_uoa_binding'
   AND control->>'issuerId'='nessie.uoa.exchange.v1' AND control->>'principalId' IS NULL
   AND control->>'organizationId' IS NULL AND control->>'teamId' IS NULL
   AND control->>'uoaOrganizationRole' IN ('owner','admin','member')
   AND control->>'authorityFence'~'^[0-9a-f]{64}$'
   AND control->>'externalOrganizationId'=receipt.external_org_id
   AND control->>'externalTeamId'=receipt.external_team_id;
 END IF;
 IF control->>'operation' IS DISTINCT FROM 'auth_begin_purpose_capability' THEN RETURN false; END IF;
 SELECT i.* INTO intent FROM security.team_creation_intents i
  WHERE i.id=receipt.creation_intent_id AND i.fence=receipt.creation_intent_fence
   AND i.use_nonce=receipt.control_nonce AND i.created_team_id=receipt.team_id;
 IF intent.id IS NULL OR intent.expires_at<=clock_timestamp()
  OR to_timestamp((intent.original_control->>'expiresAt')::numeric/1000)<=clock_timestamp()
  OR receipt.original_binding_digest IS DISTINCT FROM encode(public.digest(intent.original_binding::text,'sha256'),'hex')
  THEN RETURN false; END IF;
 binding:=security.auth_original_personal_binding(intent.original_control);
 IF binding IS NULL OR binding->>'source_mode' IS DISTINCT FROM 'interactive'
  OR (binding->>'expires_at')::timestamptz<=clock_timestamp()
  OR (intent.original_binding->>'expires_at')::timestamptz<=clock_timestamp()
  OR binding->>'organization_id' IS DISTINCT FROM receipt.organization_id::text
  OR EXISTS(SELECT 1 FROM unnest(ARRAY['session_id','scope_generation','principal_id','subject_version',
    'organization_id','team_id','external_org_id','external_team_id','uoa_subject','uoa_token_version','source_mode']) k
   WHERE binding->>k IS DISTINCT FROM intent.original_binding->>k) THEN RETURN false; END IF;
 IF receipt.source_mode='local_creation' THEN
  roles:=security.local_current_roles();
  RETURN security.local_identity_enabled() AND roles->>'organizationRole' IN ('owner','admin')
   AND control->>'kind'='interactive_session' AND control->>'issuerId'='nessie.session.v1'
   AND intent.local_name IS NOT NULL AND binding->>'uoa_subject' IS NULL
   AND receipt.external_org_id IS NULL AND receipt.external_team_id IS NULL
   AND intent.original_control=control;
 END IF;
 RETURN receipt.source_mode='uoa_creation' AND intent.local_name IS NULL
  AND control->>'kind'='verified_uoa_binding' AND control->>'uoaOrganizationRole' IN ('owner','admin')
  AND control->>'issuerId'=(CASE intent.original_control->>'kind' WHEN 'interactive_session' THEN 'nessie.uoa.team-create.v1'
    WHEN 'job_receipt' THEN 'nessie.uoa.team-create-job.v1' END)
  AND intent.external_new_team_id=receipt.external_team_id
  AND binding->>'external_org_id'=receipt.external_org_id
  AND NOT EXISTS(SELECT 1 FROM unnest(ARRAY['principalId','subjectVersion','organizationId','teamId','authorityRef',
    'authorityFence','externalOrganizationId','uoaSubject','uoaTokenVersion']) k
   WHERE control->>k IS DISTINCT FROM intent.original_control->>k);
EXCEPTION WHEN data_exception OR invalid_text_representation THEN RETURN false;
END $source$;
ALTER FUNCTION security.auth_new_team_audit_source_active(uuid) OWNER TO nessie_scope_verifier;
REVOKE ALL ON FUNCTION security.auth_new_team_audit_source_active(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.auth_new_team_audit_source_active(uuid) TO nessie_auth_broker_owner;

GRANT INSERT(organization_id,team_id,chain_version,anchor_digest,created_at) ON security.audit_v2_anchors
 TO nessie_auth_broker_owner;
CREATE POLICY original_new_team_anchor ON security.audit_v2_anchors FOR INSERT TO nessie_auth_broker_owner
 WITH CHECK(chain_version=2 AND EXISTS(SELECT 1 FROM security.new_team_audit_receipts r
  WHERE r.organization_id=audit_v2_anchors.organization_id AND r.team_id=audit_v2_anchors.team_id
   AND r.backend_pid=pg_backend_pid() AND r.full_xid=pg_current_xact_id()::text AND r.consumed_at IS NULL
   AND r.control_nonce::text=security.current_control()->>'nonce'
   AND security.auth_new_team_audit_source_active(r.id)));

CREATE FUNCTION security.auth_install_new_team_audit_anchor(receipt_id uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,security AS $install$
DECLARE receipt security.new_team_audit_receipts;
BEGIN
 SELECT r.* INTO receipt FROM security.new_team_audit_receipts r WHERE r.id=receipt_id FOR UPDATE;
 IF receipt.id IS NULL OR receipt.consumed_at IS NOT NULL
  OR NOT COALESCE(security.auth_new_team_audit_source_active(receipt_id),false) THEN
  RAISE EXCEPTION 'Original new-Team audit source refused' USING ERRCODE='42501'; END IF;
 INSERT INTO security.audit_v2_anchors(organization_id,team_id,chain_version,anchor_digest,created_at)
 VALUES(receipt.organization_id,receipt.team_id,2,encode(public.digest(
  jsonb_build_array('nessie.audit.new-team-genesis.v1',receipt.receipt_digest,
    receipt.organization_id,receipt.team_id)::text,'sha256'),'hex'),clock_timestamp());
 IF NOT COALESCE(security.auth_new_team_audit_source_active(receipt_id),false) THEN
  RAISE EXCEPTION 'Original new-Team audit source refused' USING ERRCODE='42501'; END IF;
 UPDATE security.new_team_audit_receipts SET consumed_at=clock_timestamp() WHERE id=receipt_id;
END $install$;
ALTER FUNCTION security.auth_install_new_team_audit_anchor(uuid) OWNER TO nessie_auth_broker_owner;
REVOKE ALL ON FUNCTION security.auth_install_new_team_audit_anchor(uuid) FROM PUBLIC;

CREATE FUNCTION security.capture_original_new_team_audit() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog,security AS $capture$
DECLARE control jsonb; intent security.team_creation_intents; binding jsonb;
 receipt security.new_team_audit_receipts; mode text; expiry timestamptz;
BEGIN
 -- A directory row imported offline is not proof of a newly authorized Team.
 IF current_user<>'nessie_auth_broker_owner' THEN RETURN NEW; END IF;
 control:=security.current_control();
 IF control IS NULL OR NEW.system_managed THEN RETURN NEW; END IF;
 IF control->>'operation'='auth_bind_verified_team' AND control->>'kind'='verified_uoa_binding'
  AND control->>'issuerId'='nessie.uoa.exchange.v1' THEN
  IF NEW.external_org_id IS DISTINCT FROM control->>'externalOrganizationId'
   OR NEW.external_team_id IS DISTINCT FROM control->>'externalTeamId' OR NEW.name IS NOT NULL THEN
   RAISE EXCEPTION 'Original new-Team audit source refused' USING ERRCODE='42501'; END IF;
  mode:='uoa_exchange'; expiry:=to_timestamp((control->>'expiresAt')::numeric/1000);
 ELSIF control->>'operation'='auth_begin_purpose_capability' THEN
  SELECT i.* INTO intent FROM security.team_creation_intents i WHERE i.created_team_id=NEW.id
   AND i.use_nonce=(control->>'nonce')::uuid AND i.consumed_at IS NULL AND i.expires_at>clock_timestamp();
  IF intent.id IS NULL OR NOT security.auth_team_creation_row_permitted(to_jsonb(NEW),'insert') THEN
   RAISE EXCEPTION 'Original new-Team audit source refused' USING ERRCODE='42501'; END IF;
  binding:=security.auth_original_personal_binding(intent.original_control);
  IF binding IS NULL OR binding->>'source_mode' IS DISTINCT FROM 'interactive' THEN
   RAISE EXCEPTION 'Original new-Team audit source refused' USING ERRCODE='42501'; END IF;
  -- Retain the actual original human SID through the insert and commit. A new
  -- browser session for the same person is never a substitute after this wait.
  PERFORM 1 FROM public.auth_sessions s WHERE s.id=(binding->>'session_id')::uuid FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Original new-Team audit source refused' USING ERRCODE='42501'; END IF;
  mode:=CASE WHEN intent.local_name IS NULL THEN 'uoa_creation' ELSE 'local_creation' END;
  expiry:=LEAST(to_timestamp((control->>'expiresAt')::numeric/1000),intent.expires_at,
   to_timestamp((intent.original_control->>'expiresAt')::numeric/1000),(binding->>'expires_at')::timestamptz);
 ELSE RETURN NEW; END IF;
 IF expiry<=clock_timestamp() THEN
  RAISE EXCEPTION 'Original new-Team audit source refused' USING ERRCODE='42501'; END IF;
 receipt.id:=gen_random_uuid(); receipt.organization_id:=NEW.organization_id; receipt.team_id:=NEW.id;
 receipt.external_org_id:=NEW.external_org_id; receipt.external_team_id:=NEW.external_team_id;
 receipt.source_mode:=mode; receipt.control_nonce:=(control->>'nonce')::uuid; receipt.captured_control:=control;
 receipt.creation_intent_id:=intent.id; receipt.creation_intent_fence:=intent.fence;
 receipt.original_binding_digest:=CASE WHEN intent.id IS NOT NULL THEN
  encode(public.digest(intent.original_binding::text,'sha256'),'hex') END;
 receipt.backend_pid:=pg_backend_pid(); receipt.full_xid:=pg_current_xact_id()::text;
 receipt.expires_at:=expiry; receipt.receipt_digest:=security.new_team_audit_receipt_digest(receipt);
 INSERT INTO security.new_team_audit_receipts(id,organization_id,team_id,external_org_id,external_team_id,
  source_mode,control_nonce,captured_control,creation_intent_id,creation_intent_fence,original_binding_digest,
  backend_pid,full_xid,expires_at,receipt_digest)
 VALUES(receipt.id,receipt.organization_id,receipt.team_id,receipt.external_org_id,receipt.external_team_id,
  receipt.source_mode,receipt.control_nonce,receipt.captured_control,receipt.creation_intent_id,receipt.creation_intent_fence,
  receipt.original_binding_digest,receipt.backend_pid,receipt.full_xid,receipt.expires_at,receipt.receipt_digest);
 PERFORM security.auth_install_new_team_audit_anchor(receipt.id);
 RETURN NEW;
END $capture$;
ALTER FUNCTION security.capture_original_new_team_audit() OWNER TO nessie_auth_broker_owner;
REVOKE ALL ON FUNCTION security.capture_original_new_team_audit() FROM PUBLIC;
CREATE TRIGGER original_new_team_audit AFTER INSERT ON public.teams FOR EACH ROW
 EXECUTE FUNCTION security.capture_original_new_team_audit();

CREATE FUNCTION security.guard_new_team_audit_receipt() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog,security AS $immutable$
BEGIN
 IF TG_OP<>'UPDATE' OR current_user<>'nessie_auth_broker_owner' OR OLD.consumed_at IS NOT NULL
  OR NEW.consumed_at IS NULL OR to_jsonb(NEW)-'consumed_at' IS DISTINCT FROM to_jsonb(OLD)-'consumed_at' THEN
  RAISE EXCEPTION 'New-Team audit receipt is immutable' USING ERRCODE='42501'; END IF;
 RETURN NEW;
END $immutable$;
ALTER FUNCTION security.guard_new_team_audit_receipt() OWNER TO nessie_auth_broker_owner;
REVOKE ALL ON FUNCTION security.guard_new_team_audit_receipt() FROM PUBLIC;
CREATE TRIGGER immutable_new_team_audit_receipt BEFORE UPDATE OR DELETE ON security.new_team_audit_receipts
 FOR EACH ROW EXECUTE FUNCTION security.guard_new_team_audit_receipt();

CREATE FUNCTION security.guard_new_team_audit_commit() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,security AS $commit$
DECLARE receipt security.new_team_audit_receipts;
BEGIN
 SELECT r.* INTO receipt FROM security.new_team_audit_receipts r WHERE r.id=NEW.id;
 IF receipt.id IS NULL OR receipt.consumed_at IS NULL
  OR NOT COALESCE(security.auth_new_team_audit_source_active(receipt.id),false) THEN
  RAISE EXCEPTION 'Original new-Team audit commit refused' USING ERRCODE='42501'; END IF;
 IF receipt.source_mode='uoa_exchange' THEN
  IF NOT EXISTS(SELECT 1 FROM security.uoa_binding_intents i
   WHERE i.id::text=receipt.captured_control->>'authorityRef' AND i.fence=receipt.captured_control->>'authorityFence'
    AND i.organization_id=receipt.organization_id AND i.team_id=receipt.team_id
    AND i.external_org_id=receipt.external_org_id AND i.external_team_id=receipt.external_team_id
    AND i.uoa_subject=receipt.captured_control->>'uoaSubject'
    AND i.uoa_token_version::text=receipt.captured_control->>'uoaTokenVersion'
    AND i.expires_at>clock_timestamp() AND i.issuer_expires_at>clock_timestamp()) THEN
   RAISE EXCEPTION 'Original new-Team audit commit refused' USING ERRCODE='42501'; END IF;
 ELSIF NOT EXISTS(SELECT 1 FROM security.team_creation_intents i WHERE i.id=receipt.creation_intent_id
  AND i.fence=receipt.creation_intent_fence AND i.created_team_id=receipt.team_id
  AND i.use_nonce=receipt.control_nonce AND i.consumed_at IS NOT NULL AND i.expires_at>clock_timestamp()) THEN
  RAISE EXCEPTION 'Original new-Team audit commit refused' USING ERRCODE='42501';
 END IF;
 RETURN NEW;
END $commit$;
ALTER FUNCTION security.guard_new_team_audit_commit() OWNER TO nessie_auth_broker_owner;
REVOKE ALL ON FUNCTION security.guard_new_team_audit_commit() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER original_new_team_audit_commit AFTER INSERT ON security.new_team_audit_receipts
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.guard_new_team_audit_commit();

INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,signature,definition_digest,privilege_digest)
 SELECT 'security',p.proname,'function',p.proargtypes::text,security.function_contract_digest(p.oid),
  encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex') FROM pg_proc p
 JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security' AND p.proname IN
 ('new_team_audit_receipt_digest','auth_new_team_audit_source_active','auth_install_new_team_audit_anchor',
  'capture_original_new_team_audit','guard_new_team_audit_receipt','guard_new_team_audit_commit');
SELECT security.record_table_contracts('public',ARRAY['teams','auth_sessions']);
SELECT security.record_table_contracts('security',ARRAY['new_team_audit_receipts','audit_v2_anchors','team_creation_intents']);
