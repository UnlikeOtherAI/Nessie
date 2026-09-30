-- Every call revalidates original authority. Reuse preserves a frozen envelope,
-- not a cached authorization or a mutable configured source's latest grant.
CREATE OR REPLACE FUNCTION security.capture_queue_source_authority() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $capture$
DECLARE scope jsonb := security.require_team_scope(); binding jsonb; grant_row security.source_authority_grants;
 authority_kind text := scope->>'authorityKind';
BEGIN
 IF authority_kind IN ('job_claim','sweep_claim') THEN
  SELECT g.* INTO grant_row FROM security.source_authority_grants g
   WHERE g.id=(scope->>'sourceAuthorityRef')::uuid AND g.grant_fence=scope->>'sourceAuthorityFence';
  IF grant_row.id IS NULL OR NOT security.source_authority_active(grant_row.id,grant_row.grant_fence,
   (scope->>'organizationId')::uuid,(scope->>'teamId')::uuid,scope->>'principalKind',scope->>'principalId',
   scope->>'subjectVersion') THEN RAISE EXCEPTION 'Original source authority refused' USING ERRCODE='42501'; END IF;
 ELSIF authority_kind IN ('human_session','agent_credential','voice_credential') THEN
  IF authority_kind='human_session' THEN binding := security.session_source_metadata(scope);
  ELSE binding := security.credential_source_metadata(scope); END IF;
  IF binding IS NULL THEN RAISE EXCEPTION 'Original authority binding refused' USING ERRCODE='42501'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(jsonb_build_array(authority_kind,scope->>'authorityRef',
   scope->>'authorityFence',scope->>'organizationId',scope->>'teamId',scope->>'principalId',scope->>'subjectVersion',
   binding->>'external_org_id',binding->>'external_team_id',binding->>'uoa_subject',binding->>'uoa_token_version')::text,206));
  -- Recheck after waiting for a concurrent capture. No expiry or epoch is extended.
  IF authority_kind='human_session' THEN binding := security.session_source_metadata(scope);
  ELSE binding := security.credential_source_metadata(scope); END IF;
  IF binding IS NULL THEN RAISE EXCEPTION 'Original authority binding refused' USING ERRCODE='42501'; END IF;
  SELECT g.* INTO grant_row FROM security.source_authority_grants g
   WHERE g.mode='interactive' AND g.principal_kind='user' AND g.principal_id=scope->>'principalId'
   AND g.authorizer_user_id::text=scope->>'principalId' AND g.subject_version::text=scope->>'subjectVersion'
   AND g.organization_id::text=scope->>'organizationId' AND g.team_id::text=scope->>'teamId'
   AND g.source_kind=authority_kind AND g.source_ref=(scope->>'authorityRef')::uuid
   AND g.issuing_authority_kind=authority_kind AND g.issuing_authority_ref=(scope->>'authorityRef')::uuid
   AND g.issuing_authority_fence=scope->>'authorityFence'
   AND g.external_org_id IS NOT DISTINCT FROM binding->>'external_org_id'
   AND g.external_team_id IS NOT DISTINCT FROM binding->>'external_team_id'
   AND g.uoa_subject IS NOT DISTINCT FROM binding->>'uoa_subject'
   AND g.uoa_token_version::text IS NOT DISTINCT FROM binding->>'uoa_token_version'
   AND g.expires_at=(binding->>'expires_at')::timestamptz AND g.revoked_at IS NULL
   AND g.expires_at>statement_timestamp() ORDER BY g.created_at,g.id LIMIT 1;
  IF grant_row.id IS NULL THEN
   INSERT INTO security.source_authority_grants(organization_id,team_id,mode,principal_kind,principal_id,subject_version,
    authorizer_user_id,source_kind,source_ref,issuing_authority_kind,issuing_authority_ref,issuing_authority_fence,
    external_org_id,external_team_id,uoa_subject,uoa_token_version,expires_at)
   VALUES((scope->>'organizationId')::uuid,(scope->>'teamId')::uuid,'interactive','user',scope->>'principalId',
    (scope->>'subjectVersion')::bigint,(scope->>'principalId')::uuid,authority_kind,(scope->>'authorityRef')::uuid,
    authority_kind,(scope->>'authorityRef')::uuid,scope->>'authorityFence',binding->>'external_org_id',
    binding->>'external_team_id',binding->>'uoa_subject',(binding->>'uoa_token_version')::bigint,
    (binding->>'expires_at')::timestamptz) RETURNING * INTO grant_row;
  END IF;
  IF NOT security.source_authority_active(grant_row.id,grant_row.grant_fence,grant_row.organization_id,
   grant_row.team_id,grant_row.principal_kind,grant_row.principal_id,grant_row.subject_version::text)
   THEN RAISE EXCEPTION 'Original source authority refused' USING ERRCODE='42501'; END IF;
 ELSE RAISE EXCEPTION 'Original authority binding refused' USING ERRCODE='42501';
 END IF;
 RETURN jsonb_build_object('id',grant_row.id,'kind',grant_row.source_kind,'fence',grant_row.grant_fence,
  'authorizerUserId',grant_row.authorizer_user_id);
END $capture$;
UPDATE security.protected_catalogue c SET definition_digest=security.function_contract_digest(p.oid),
 privilege_digest=encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex')
FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security'
 AND c.schema_name='security' AND c.object_kind='function' AND c.signature=p.proargtypes::text
 AND c.object_name=p.proname AND p.proname='capture_queue_source_authority';
