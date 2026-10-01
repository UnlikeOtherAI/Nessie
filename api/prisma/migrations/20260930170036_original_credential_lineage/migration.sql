-- Preserve the qualified verifier and every other original source branch.
-- Credential access additionally retains its actual issuing human SID/generation.
ALTER FUNCTION security.scope_authority_active(jsonb)
 RENAME TO scope_authority_active_before_original_credential_lineage;
REVOKE ALL ON FUNCTION security.scope_authority_active_before_original_credential_lineage(jsonb) FROM PUBLIC;

CREATE FUNCTION security.scope_authority_active(fields jsonb) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $authority$
BEGIN
 IF fields->>12 IN ('agent_credential','voice_credential') THEN
  IF security.credential_source_metadata(jsonb_build_object('authorityKind',fields->>12,
    'principalKind',fields->>9,'principalId',fields->>10,'subjectVersion',fields->>11,
    'organizationId',fields->>7,'teamId',fields->>8,'authorityRef',fields->>13,
    'authorityFence',fields->>14,'externalOrganizationId',NULLIF(fields->>15,''),
    'externalTeamId',NULLIF(fields->>16,''))) IS NULL THEN RETURN false; END IF;
 END IF;
 RETURN security.scope_authority_active_before_original_credential_lineage(fields);
END $authority$;
ALTER FUNCTION security.scope_authority_active(jsonb) OWNER TO nessie_scope_verifier;
REVOKE ALL ON FUNCTION security.scope_authority_active(jsonb) FROM PUBLIC;

INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,signature,definition_digest,privilege_digest)
 SELECT 'security',p.proname,'function',p.proargtypes::text,security.function_contract_digest(p.oid),
  encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex') FROM pg_proc p
 JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security' AND p.proname IN
 ('scope_authority_active','scope_authority_active_before_original_credential_lineage')
 ON CONFLICT(schema_name,object_name,object_kind,signature) DO UPDATE
 SET definition_digest=EXCLUDED.definition_digest,privilege_digest=EXCLUDED.privilege_digest;
