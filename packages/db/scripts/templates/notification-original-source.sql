-- A fixed notification control keeps its real original source. Local is an
-- explicit offline mode with unbound native authority; UOA never falls back.
CREATE FUNCTION security.notification_request_active(c jsonb) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $source$
DECLARE s jsonb;b jsonb;
BEGIN
 IF c IS NULL OR c->>'kind' NOT IN ('interactive_session','credential_authority','job_receipt','sweep_receipt')
  OR (c->>'expiresAt')::bigint<=extract(epoch FROM clock_timestamp())*1000 THEN RETURN false; END IF;
 IF c->>'externalOrganizationId' IS NOT NULL THEN
  IF security.local_identity_enabled() THEN RETURN false; END IF;
  RETURN security.auth_family_request_active(c||jsonb_build_object('operation','auth_begin_purpose_capability'));
 END IF;
 IF NOT security.local_identity_enabled() OR c->>'externalTeamId' IS NOT NULL OR c->>'uoaSubject' IS NOT NULL
  OR c->>'uoaTokenVersion' IS NOT NULL THEN RETURN false; END IF;
 IF c->>'kind' IN ('job_receipt','sweep_receipt') THEN
  RETURN security.auth_family_request_active(c||jsonb_build_object('operation','auth_begin_purpose_capability'));
 END IF;
 s:=c||jsonb_build_object('principalKind','user','authorityKind',CASE c->>'kind'
  WHEN 'interactive_session' THEN 'human_session' ELSE c->>'issuerId' END);
 IF c->>'kind'='interactive_session' THEN
  b:=security.notification_recipient_binding((c->>'authorityRef')::uuid,(c->>'authorityFence')::bigint,
   (c->>'organizationId')::uuid,(c->>'teamId')::uuid,(c->>'principalId')::uuid);
  RETURN b IS NOT NULL AND b->>'subject_version'=c->>'subjectVersion'
   AND b->>'localOrganizationRole'=c->>'uoaOrganizationRole';
 END IF;
 b:=security.credential_source_metadata(s);
 RETURN b IS NOT NULL AND b->>'external_org_id' IS NULL AND b->>'uoa_subject' IS NULL;
END $source$;
ALTER FUNCTION security.notification_request_active(jsonb) OWNER TO nessie_scope_verifier;
REVOKE ALL ON FUNCTION security.notification_request_active(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.notification_request_active(jsonb) TO nessie_notification_commit_owner,nessie_auth_broker_owner;

-- @ORIGINAL_SOURCE_LOCK@
