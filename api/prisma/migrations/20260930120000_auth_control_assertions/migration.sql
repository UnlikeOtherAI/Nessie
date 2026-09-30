-- Domain-separated fixed control RPC assertions. A control proof never admits team content.
CREATE TABLE security.control_use_receipts (
  nonce uuid PRIMARY KEY, operation text NOT NULL, frame_digest text NOT NULL,
  backend_pid integer NOT NULL, full_xid text NOT NULL, expires_at timestamptz NOT NULL,
  CHECK(frame_digest ~ '^[0-9a-f]{64}$')
);
ALTER TABLE security.control_use_receipts OWNER TO nessie_data_owner;
ALTER TABLE security.control_use_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE security.control_use_receipts FORCE ROW LEVEL SECURITY;
REVOKE ALL ON security.control_use_receipts FROM PUBLIC;
GRANT SELECT,INSERT ON security.control_use_receipts TO nessie_scope_verifier;
CREATE POLICY private_verifier ON security.control_use_receipts TO nessie_scope_verifier
  USING(true) WITH CHECK(true);
INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,model_class)
  VALUES('security','control_use_receipts','table','I');

CREATE TABLE security.authentication_installation (
  singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
  local_identity_enabled boolean NOT NULL DEFAULT false
);
ALTER TABLE security.authentication_installation OWNER TO nessie_data_owner;
ALTER TABLE security.authentication_installation ENABLE ROW LEVEL SECURITY;
ALTER TABLE security.authentication_installation FORCE ROW LEVEL SECURITY;
REVOKE ALL ON security.authentication_installation FROM PUBLIC;
GRANT SELECT ON security.authentication_installation TO nessie_scope_verifier;
CREATE POLICY private_verifier ON security.authentication_installation TO nessie_scope_verifier USING(true);
INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,model_class)
  VALUES('security','authentication_installation','table','I');
INSERT INTO security.authentication_installation(singleton,local_identity_enabled) VALUES(true,false);

-- Offline one-shot installation only. Never granted to a serving/control login.
CREATE FUNCTION security.install_authentication_mode(local_identity_enabled boolean) RETURNS void
LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog,security AS $install$
  UPDATE security.authentication_installation SET local_identity_enabled=install_authentication_mode.local_identity_enabled
    WHERE singleton
$install$;
REVOKE ALL ON FUNCTION security.install_authentication_mode(boolean) FROM PUBLIC;

CREATE FUNCTION security.control_frame(wire text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $verify$
DECLARE encoded text; bytes bytea; fields jsonb; key bytea; deployment security.scope_deployments;
  issued_ms bigint; expiry_ms bigint; now_ms bigint;
BEGIN
  IF wire IS NULL OR length(wire)>8192 OR wire !~ '^[A-Za-z0-9_-]+\.[0-9a-f]{64}$' THEN RETURN NULL; END IF;
  encoded := translate(split_part(wire,'.',1),'-_','+/');
  bytes := decode(encoded || repeat('=',(4-length(encoded)%4)%4),'base64');
  fields := convert_from(bytes,'UTF8')::jsonb;
  IF jsonb_typeof(fields)<>'array' OR jsonb_array_length(fields)<>27
    OR EXISTS(SELECT 1 FROM jsonb_array_elements(fields) f WHERE jsonb_typeof(f)<>'string' OR length(f#>>'{}')>512)
    OR fields->>0<>'1' OR fields->>1 NOT IN ('nessie.auth-control.transaction.v1',
      'nessie.policy-control.transaction.v1','nessie.descriptor-control.transaction.v1',
      'nessie.dispatch-control.transaction.v1')
    OR fields->>7 !~ '^(auth|policy|descriptor|dispatch)_[a-z_]+$'
    OR fields->>8 !~ '^[0-9a-f]{64}$' OR fields->>22 !~ '^[0-9a-f]{64}$'
    OR fields->>25 !~ '^[0-9a-f-]{36}$' OR fields->>26 !~ '^[A-Za-z0-9_.-]{1,64}$'
    OR fields->>9 NOT IN ('interactive_session','session_probe','verified_uoa_binding','local_install',
      'refresh_family','credential_bearer','job_receipt','local_login','credential_authority',
      'deployment_service','worker_boot','sweep_receipt','policy_source') THEN RETURN NULL; END IF;
  SELECT * INTO deployment FROM security.scope_deployments WHERE singleton AND active;
  SELECT key_material INTO key FROM security.scope_signing_keys WHERE key_id=fields->>26
    AND revoked_at IS NULL AND not_before<=statement_timestamp() AND expires_at>statement_timestamp();
  IF key IS NULL OR deployment.audience IS NULL
    OR encode(public.hmac(bytes,key,'sha256'),'hex')<>split_part(wire,'.',2)
    OR fields->>2<>deployment.audience OR fields->>3<>current_database()
    OR fields->>3<>deployment.database_name::text OR fields->>4<>deployment.database_oid::text
    OR deployment.database_oid<>(SELECT oid FROM pg_database WHERE datname=current_database())
    OR fields->>5<>pg_backend_pid()::text OR fields->>6<>pg_current_xact_id()::text THEN RETURN NULL; END IF;
  issued_ms := (fields->>23)::bigint; expiry_ms := (fields->>24)::bigint;
  now_ms := floor(extract(epoch FROM statement_timestamp())*1000)::bigint;
  IF issued_ms>now_ms+1000 OR issued_ms<now_ms-30000 OR expiry_ms<=now_ms
    OR expiry_ms<=issued_ms OR expiry_ms-issued_ms>30000 THEN RETURN NULL; END IF;
  IF (fields->>9<>'policy_source' AND ((fields->>12='')<>(fields->>13='') OR (fields->>16='')<>(fields->>17='')))
    OR (fields->>18='')<>(fields->>19='') OR (fields->>11<>'' AND fields->>11 !~ '^\d+$')
    OR (fields->>19<>'' AND fields->>19 !~ '^\d+$') THEN RETURN NULL; END IF;
  IF fields->>9 IN ('interactive_session','session_probe','job_receipt','credential_authority','sweep_receipt')
    AND EXISTS(SELECT 1 FROM unnest(ARRAY[10,11,12,13,14,15]) i WHERE fields->>i='') THEN RETURN NULL; END IF;
  IF fields->>9='session_probe' AND fields->>20<>'' THEN RETURN NULL; END IF;
  IF fields->>9='credential_authority' AND fields->>21 NOT IN ('agent_credential','voice_credential') THEN RETURN NULL; END IF;
  IF fields->>9 IN ('local_install','local_login','credential_bearer','deployment_service')
    AND EXISTS(SELECT 1 FROM unnest(ARRAY[10,11,12,13,14,15,16,17,18,19,20]) i WHERE fields->>i<>'') THEN RETURN NULL; END IF;
  IF fields->>9='deployment_service' AND fields->>21<>'nessie.deployment.service.v1' THEN RETURN NULL; END IF;
  IF fields->>9='worker_boot' AND (fields->>21<>'dispatch' OR fields->>10='' OR fields->>14=''
    OR fields->>15 !~ '^\d+$' OR EXISTS(SELECT 1 FROM unnest(ARRAY[11,12,13,16,17,18,19,20]) i
      WHERE fields->>i<>'')) THEN RETURN NULL; END IF;
  IF fields->>9='verified_uoa_binding'
    AND EXISTS(SELECT 1 FROM unnest(ARRAY[14,15,16,17,18,19]) i WHERE fields->>i='') THEN RETURN NULL; END IF;
  IF fields->>9='policy_source' AND (fields->>21<>'nessie.org-policy.relay.v1'
    OR EXISTS(SELECT 1 FROM unnest(ARRAY[10,11,12,14,15]) i WHERE fields->>i='')
    OR fields->>13<>'' OR fields->>17<>'' OR fields->>15 !~ '^[0-9a-f]{64}$'
    OR (fields->>16='')<>(fields->>18='') OR fields->>20 NOT IN ('owner','admin')) THEN RETURN NULL; END IF;
  RETURN fields;
EXCEPTION WHEN data_exception OR numeric_value_out_of_range OR invalid_text_representation THEN RETURN NULL;
END $verify$;
ALTER FUNCTION security.control_frame(text) OWNER TO nessie_scope_verifier;
REVOKE ALL ON FUNCTION security.control_frame(text) FROM PUBLIC;

CREATE FUNCTION security.control_metadata(fields jsonb) RETURNS jsonb
LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog AS $metadata$
SELECT jsonb_build_object('kind',fields->>9,'principalId',NULLIF(fields->>10,''),
  'subjectVersion',NULLIF(fields->>11,''),'organizationId',NULLIF(fields->>12,''),'teamId',NULLIF(fields->>13,''),
  'authorityRef',NULLIF(fields->>14,''),'authorityFence',NULLIF(fields->>15,''),
  'externalOrganizationId',NULLIF(fields->>16,''),'externalTeamId',NULLIF(fields->>17,''),
  'uoaSubject',NULLIF(fields->>18,''),'uoaTokenVersion',NULLIF(fields->>19,''),
  'uoaOrganizationRole',NULLIF(fields->>20,''),'issuerId',fields->>21,'evidenceDigest',fields->>22,
  'issuedAt',(fields->>23)::bigint,'expiresAt',(fields->>24)::bigint,
  'operation',fields->>7,'nonce',fields->>25,'inputDigest',fields->>8)
$metadata$;
REVOKE ALL ON FUNCTION security.control_metadata(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.control_metadata(jsonb) TO nessie_scope_verifier;

CREATE FUNCTION security.require_control(input jsonb,expected_operation text,expected_class text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $require$
DECLARE fields jsonb; wire text := input->>'_controlAssertion'; domain text;
BEGIN
  domain := CASE expected_class WHEN 'nessie_auth_control' THEN 'auth' WHEN 'nessie_policy_control' THEN 'policy'
    WHEN 'nessie_descriptor_control' THEN 'descriptor' WHEN 'nessie_dispatch_control' THEN 'dispatch' END;
  IF domain IS NULL OR jsonb_typeof(input)<>'object' OR octet_length(input::text)>139264
    OR NOT pg_has_role(session_user,expected_class,'MEMBER') THEN
    RAISE EXCEPTION 'Control authority refused' USING ERRCODE='42501'; END IF;
  fields := security.control_frame(wire);
  IF fields IS NULL OR fields->>1<>'nessie.' || domain || '-control.transaction.v1'
    OR fields->>7<>expected_operation OR expected_operation NOT LIKE domain || '\_%'
    OR fields->>8<>encode(public.digest((input-'_controlAssertion')::text,'sha256'),'hex') THEN
    RAISE EXCEPTION 'Control authority refused' USING ERRCODE='42501'; END IF;
  INSERT INTO security.control_use_receipts(nonce,operation,frame_digest,backend_pid,full_xid,expires_at)
    VALUES((fields->>25)::uuid,expected_operation,encode(public.digest(wire,'sha256'),'hex'),
      pg_backend_pid(),pg_current_xact_id()::text,to_timestamp((fields->>24)::numeric/1000));
  PERFORM set_config('nessie.control_assertion',wire,true);
  RETURN security.control_metadata(fields);
EXCEPTION WHEN unique_violation THEN RAISE EXCEPTION 'Control authority refused' USING ERRCODE='42501';
END $require$;
ALTER FUNCTION security.require_control(jsonb,text,text) OWNER TO nessie_scope_verifier;
REVOKE ALL ON FUNCTION security.require_control(jsonb,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.require_control(jsonb,text,text) TO nessie_auth_broker_owner,
  nessie_policy_broker_owner,nessie_descriptor_broker_owner,nessie_dispatch_broker_owner,
  nessie_directory_asset_owner,nessie_budget_predicate_owner;

CREATE FUNCTION security.current_control() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $current$
DECLARE wire text := current_setting('nessie.control_assertion',true); fields jsonb;
BEGIN
  fields := security.control_frame(wire);
  IF fields IS NULL OR NOT EXISTS(SELECT 1 FROM security.control_use_receipts r
    WHERE r.nonce=(fields->>25)::uuid AND r.operation=fields->>7 AND r.backend_pid=pg_backend_pid()
      AND r.full_xid=pg_current_xact_id()::text AND r.frame_digest=encode(public.digest(wire,'sha256'),'hex')
      AND r.expires_at>statement_timestamp()) THEN RETURN NULL; END IF;
  RETURN security.control_metadata(fields);
END $current$;
ALTER FUNCTION security.current_control() OWNER TO nessie_scope_verifier;
REVOKE ALL ON FUNCTION security.current_control() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.current_control() TO nessie_auth_broker_owner,
  nessie_policy_broker_owner,nessie_descriptor_broker_owner,nessie_dispatch_broker_owner,
  nessie_directory_asset_owner,nessie_budget_predicate_owner;

CREATE FUNCTION security.local_identity_enabled() RETURNS boolean
LANGUAGE sql SECURITY DEFINER STABLE SET search_path=pg_catalog,security AS $local$
  SELECT COALESCE((SELECT local_identity_enabled FROM security.authentication_installation WHERE singleton),false)
$local$;
ALTER FUNCTION security.local_identity_enabled() OWNER TO nessie_scope_verifier;
REVOKE ALL ON FUNCTION security.local_identity_enabled() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.local_identity_enabled() TO nessie_auth_broker_owner,
  nessie_directory_asset_owner,nessie_descriptor_broker_owner;

INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,signature,definition_digest,privilege_digest)
SELECT 'security',p.proname,'function',p.proargtypes::text,security.function_contract_digest(p.oid),
  encode(public.digest(COALESCE(p.proacl::text,'') || ':' || p.proowner::text,'sha256'),'hex')
FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security'
  AND p.proname IN ('install_authentication_mode','control_frame','control_metadata','require_control',
    'current_control','local_identity_enabled');
SELECT security.record_table_contracts('security',ARRAY['control_use_receipts','authentication_installation']);
