-- A presented relying-party cookie identifies its original SID and generation.
-- Its provider is original protocol metadata, never selected from request data
-- or inferred from another session/profile/account link.
ALTER FUNCTION security.auth_get_directory_binding(jsonb) RENAME TO auth_get_directory_binding_v1;
REVOKE ALL ON FUNCTION security.auth_get_directory_binding_v1(jsonb) FROM PUBLIC,nessie_auth_control;
UPDATE security.protected_catalogue SET object_name='auth_get_directory_binding_v1'
 WHERE schema_name='security' AND object_kind='function' AND object_name='auth_get_directory_binding' AND signature='3802';

CREATE FUNCTION security.auth_get_directory_binding(input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $protocol$
DECLARE control jsonb;binding jsonb;provider_type text;now_at timestamptz;
BEGIN
 IF input->>'purpose' IS DISTINCT FROM 'own_session_protocol' THEN
  RETURN security.auth_get_directory_binding_v1(input); END IF;
 control:=security.require_control(input,'auth_get_directory_binding','nessie_auth_control');
 IF input-'_controlAssertion'-'purpose'<>'{}'::jsonb
  OR control->>'kind' IS DISTINCT FROM 'interactive_session' THEN
  RAISE EXCEPTION 'Original session protocol refused' USING ERRCODE='42501'; END IF;
 binding:=security.auth_live_team_control();
 IF binding IS NULL OR binding->>'session_id' IS DISTINCT FROM control->>'authorityRef'
  OR binding->>'scope_generation' IS DISTINCT FROM control->>'authorityFence'
  OR length(COALESCE(binding->>'provider_id','')) NOT BETWEEN 1 AND 200 THEN
  RAISE EXCEPTION 'Original session protocol refused' USING ERRCODE='42501'; END IF;
 IF binding->>'uoa_subject' IS NOT NULL THEN
  provider_type:='uoa';
 ELSIF security.local_identity_enabled() AND security.local_current_roles() IS NOT NULL
  AND binding->>'external_org_id' IS NULL AND binding->>'external_team_id' IS NULL
  AND binding->>'provider_id' IN ('local','local-bootstrap') THEN
  provider_type:='local-bootstrap';
 ELSE RAISE EXCEPTION 'Original session protocol refused' USING ERRCODE='42501'; END IF;
 IF security.auth_live_team_control() IS DISTINCT FROM binding THEN
  RAISE EXCEPTION 'Original session protocol refused' USING ERRCODE='42501'; END IF;
 now_at:=clock_timestamp();
 IF to_timestamp((control->>'expiresAt')::numeric/1000)<=now_at
  OR (binding->>'expires_at')::timestamptz<=now_at THEN
  RAISE EXCEPTION 'Original session protocol refused' USING ERRCODE='42501'; END IF;
 RETURN jsonb_build_object('providerId',binding->>'provider_id','providerType',provider_type);
EXCEPTION WHEN data_exception THEN
 RAISE EXCEPTION 'Original session protocol refused' USING ERRCODE='42501';
END $protocol$;
ALTER FUNCTION security.auth_get_directory_binding(jsonb) OWNER TO nessie_auth_broker_owner;
REVOKE ALL ON FUNCTION security.auth_get_directory_binding(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.auth_get_directory_binding(jsonb) TO nessie_auth_control;

INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,signature,definition_digest,privilege_digest)
 SELECT 'security',p.proname,'function',p.proargtypes::text,security.function_contract_digest(p.oid),
  encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex') FROM pg_proc p
 JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security'
  AND p.proname IN ('auth_get_directory_binding_v1','auth_get_directory_binding')
 ON CONFLICT(schema_name,object_name,object_kind,signature) DO UPDATE
 SET definition_digest=EXCLUDED.definition_digest,privilege_digest=EXCLUDED.privilege_digest;
