-- Fixed worker purposes retain their original boot and exact current tick.
-- Sealed comparison metadata is installed by immutable correction309; absence refuses.
ALTER FUNCTION security.auth_begin_purpose_capability(jsonb) RENAME TO auth_begin_original_team_purpose_capability;
REVOKE EXECUTE ON FUNCTION security.auth_begin_original_team_purpose_capability(jsonb) FROM nessie_auth_control;
UPDATE security.protected_catalogue SET object_name='auth_begin_original_team_purpose_capability'
 WHERE schema_name='security' AND object_kind='function'
  AND object_name='auth_begin_purpose_capability' AND signature='3802';

CREATE FUNCTION security.auth_begin_purpose_capability(input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $purpose$
DECLARE control jsonb; separated boolean;
BEGIN
 IF input->>'purpose' NOT IN ('worker_deepsignal_key_separation','worker_deepsignal_disabled_configuration') THEN
  RETURN security.auth_begin_original_team_purpose_capability(input);
 END IF;
 control:=security.require_control(input,'auth_begin_purpose_capability','nessie_auth_control');
 IF input->>'purpose'='worker_deepsignal_disabled_configuration' THEN
  -- The private genuine-runtime action derives this branch exclusively from
  -- exact local mode and absent deployment-key bytes. There is no caller flag.
  IF input-'_controlAssertion'-ARRAY['purpose','workerBootId','workerBootToken','receiptId','fence','nonce','tickKind']
    <>'{}'::jsonb OR control->>'kind' IS DISTINCT FROM 'worker_boot'
    OR NOT security.control_tick_proof_active(input,'deepsignal_key_separation') THEN
   RAISE EXCEPTION 'Original disabled deployment configuration refused' USING ERRCODE='42501';
  END IF;
  RETURN jsonb_build_object('completed',true);
 END IF;
 IF input-'_controlAssertion'-ARRAY['purpose','workerBootId','workerBootToken','receiptId','fence','nonce','tickKind',
   'comparisonKeyVersion','appKeyFingerprint']<>'{}'::jsonb
  OR jsonb_typeof(input->'comparisonKeyVersion') IS DISTINCT FROM 'string'
  OR input->>'comparisonKeyVersion' !~ '^[A-Za-z0-9_.-]{1,64}$'
  OR jsonb_typeof(input->'appKeyFingerprint') IS DISTINCT FROM 'string'
  OR input->>'appKeyFingerprint' !~ '^[0-9a-f]{64}$'
  OR control->>'kind' IS DISTINCT FROM 'worker_boot'
  OR NOT security.control_tick_proof_active(input,'deepsignal_key_separation') THEN
  RAISE EXCEPTION 'Original deployment comparison refused' USING ERRCODE='42501';
 END IF;
 IF to_regprocedure('security.product_webhook_key_separation(text,text)') IS NULL THEN
  RAISE EXCEPTION 'Sealed deployment comparison is unavailable' USING ERRCODE='42501';
 END IF;
 separated:=security.product_webhook_key_separation(input->>'comparisonKeyVersion',input->>'appKeyFingerprint');
 IF separated IS DISTINCT FROM true
  OR NOT security.control_tick_proof_active(input,'deepsignal_key_separation') THEN
  RAISE EXCEPTION 'Original deployment comparison refused' USING ERRCODE='42501';
 END IF;
 RETURN jsonb_build_object('completed',true);
END;
$purpose$;
ALTER FUNCTION security.auth_begin_purpose_capability(jsonb) OWNER TO nessie_auth_broker_owner;
REVOKE ALL ON FUNCTION security.auth_begin_purpose_capability(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.auth_begin_purpose_capability(jsonb) TO nessie_auth_control;
INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,signature,definition_digest,privilege_digest)
 SELECT 'security',p.proname,'function',p.proargtypes::text,security.function_contract_digest(p.oid),
  encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex')
 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security'
  AND p.proname IN ('auth_begin_original_team_purpose_capability','auth_begin_purpose_capability')
 ON CONFLICT(schema_name,object_name,object_kind,signature) DO UPDATE
  SET definition_digest=EXCLUDED.definition_digest,privilege_digest=EXCLUDED.privilege_digest;
