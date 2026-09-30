-- A notification recipient is admitted from its own consumed registration/family
-- receipt, never from the author's role or a replacement session/family.
ALTER FUNCTION security.auth_begin_purpose_capability(jsonb) RENAME TO auth_begin_original_product_purpose_capability;
REVOKE ALL ON FUNCTION security.auth_begin_original_product_purpose_capability(jsonb) FROM nessie_auth_control;
DELETE FROM security.protected_catalogue WHERE schema_name='security' AND object_kind='function'
 AND object_name='auth_begin_purpose_capability' AND signature='3802';
CREATE FUNCTION security.auth_begin_purpose_capability(input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $recipient$
DECLARE control jsonb; receipt security.uoa_family_use_receipts; binding jsonb; expiry bigint;
BEGIN
 IF input->>'purpose' IS DISTINCT FROM 'admit_push_recipient' THEN
  RETURN security.auth_begin_original_product_purpose_capability(input);
 END IF;
 control := security.require_control(input,'auth_begin_purpose_capability','nessie_auth_control');
 IF input-'_controlAssertion'-ARRAY['purpose','receiptId','receiptFence']<>'{}'::jsonb
  OR jsonb_typeof(input->'receiptId') IS DISTINCT FROM 'string'
  OR input->>'receiptId' !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  OR jsonb_typeof(input->'receiptFence') IS DISTINCT FROM 'string'
  OR input->>'receiptFence' !~ '^[0-9a-f]{64}$'
  OR NOT security.auth_family_request_active(control) THEN
  RAISE EXCEPTION 'Original registered recipient receipt required' USING ERRCODE='42501'; END IF;
 SELECT r.* INTO receipt FROM security.uoa_family_use_receipts r WHERE r.id=(input->>'receiptId')::uuid
  AND r.fence=input->>'receiptFence' AND r.purpose='push_recipient_personal_settings' AND r.consumed_at IS NOT NULL;
 IF receipt.id IS NULL OR NOT security.auth_family_receipt_active(receipt)
  OR receipt.endpoint_id IS NULL OR EXISTS(SELECT 1 FROM unnest(ARRAY['kind','issuerId','principalId','subjectVersion',
    'organizationId','teamId','authorityRef','authorityFence','externalOrganizationId','externalTeamId',
    'uoaSubject','uoaTokenVersion']) k WHERE receipt.request_control->>k IS DISTINCT FROM control->>k) THEN
  RETURN NULL;
 END IF;
 binding := security.auth_recipient_session_binding(receipt.session_id,receipt.scope_generation,
  receipt.organization_id,receipt.team_id,receipt.user_id);
 IF binding IS NULL OR binding->>'uoa_subject' IS DISTINCT FROM receipt.uoa_subject
  OR binding->>'uoa_token_version' IS DISTINCT FROM receipt.uoa_token_version::text
  OR binding->>'subject_version' IS DISTINCT FROM receipt.subject_version::text THEN RETURN NULL; END IF;
 expiry := LEAST((control->>'expiresAt')::bigint,floor(extract(epoch FROM receipt.expires_at)*1000)::bigint,
  floor(extract(epoch FROM (binding->>'expires_at')::timestamptz)*1000)::bigint);
 RETURN jsonb_build_object('organizationId',receipt.organization_id,'teamId',receipt.team_id,
  'principalKind','user','principalId',receipt.user_id,'subjectVersion',receipt.subject_version::text,
  'authorityKind','human_session','authorityRef',receipt.session_id,'authorityFence',receipt.scope_generation::text,
  'evidenceDigest',encode(public.digest(receipt.id::text||':'||receipt.fence||':'||receipt.session_id::text||':'||
    receipt.scope_generation::text||':'||receipt.subject_version::text,'sha256'),'hex'),
  'externalOrganizationId',receipt.external_org_id,'externalTeamId',receipt.external_team_id,
  'uoaSubject',receipt.uoa_subject,'uoaTokenVersion',receipt.uoa_token_version,
  'localOrganizationRole',NULL,'localTeamRole',NULL,'sourceMode','interactive','expiresAt',expiry);
END $recipient$;
ALTER FUNCTION security.auth_begin_purpose_capability(jsonb) OWNER TO nessie_auth_broker_owner;
REVOKE ALL ON FUNCTION security.auth_begin_purpose_capability(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.auth_begin_purpose_capability(jsonb) TO nessie_auth_control;
INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,signature,definition_digest,privilege_digest)
SELECT 'security',p.proname,'function',p.proargtypes::text,security.function_contract_digest(p.oid),
 encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex')
FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security'
 AND p.proname IN ('auth_begin_original_product_purpose_capability','auth_begin_purpose_capability');
