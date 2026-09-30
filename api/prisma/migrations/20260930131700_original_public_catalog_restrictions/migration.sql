-- Public descriptor presentation may be inherited. Private catalogue content
-- and all identity rows remain outside this fixed organization-policy boundary.
GRANT EXECUTE ON FUNCTION security.dispatch_exact_input(jsonb,text[]) TO nessie_policy_broker_owner;
CREATE FUNCTION security.catalog_restriction_source() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $source$
DECLARE control jsonb:=security.current_control();original jsonb;source jsonb;
BEGIN
 IF control IS NULL OR (control->>'expiresAt')::bigint<=floor(extract(epoch FROM clock_timestamp())*1000)::bigint THEN
  RETURN NULL; END IF;
 IF control->>'operation'='policy_get_effective_org_policy' THEN RETURN security.original_policy_source(); END IF;
 IF control->>'operation' IS DISTINCT FROM 'policy_set_org_public_catalog_restriction'
  OR control->>'kind' IS DISTINCT FROM 'interactive_session' THEN RETURN NULL; END IF;
 original:=security.inspect_current_session();
 IF original IS NULL THEN RETURN NULL; END IF;
 source:=security.session_source_metadata(original);
 IF source IS NULL OR source->>'principal_id' IS DISTINCT FROM control->>'principalId'
  OR source->>'subject_version' IS DISTINCT FROM control->>'subjectVersion'
  OR source->>'organization_id' IS DISTINCT FROM control->>'organizationId'
  OR source->>'team_id' IS DISTINCT FROM control->>'teamId'
  OR source->>'external_org_id' IS DISTINCT FROM control->>'externalOrganizationId'
  OR source->>'external_team_id' IS DISTINCT FROM control->>'externalTeamId'
  OR source->>'uoa_subject' IS DISTINCT FROM control->>'uoaSubject'
  OR source->>'uoa_token_version' IS DISTINCT FROM control->>'uoaTokenVersion' THEN RETURN NULL; END IF;
 RETURN source;
EXCEPTION WHEN data_exception THEN RETURN NULL;
END $source$;
ALTER FUNCTION security.catalog_restriction_source() OWNER TO nessie_policy_broker_owner;
REVOKE ALL ON FUNCTION security.catalog_restriction_source() FROM PUBLIC;

CREATE FUNCTION security.catalog_restriction_administrator() RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $admin$
DECLARE source jsonb:=security.catalog_restriction_source();control jsonb:=security.current_control();role text;
BEGIN
 IF source IS NULL OR control->>'operation' IS DISTINCT FROM 'policy_set_org_public_catalog_restriction'
  OR control->>'kind' IS DISTINCT FROM 'interactive_session' THEN RETURN false; END IF;
 role:=CASE WHEN source->>'uoa_subject' IS NULL THEN security.local_current_roles()->>'organizationRole'
  ELSE control->>'uoaOrganizationRole' END;
 RETURN COALESCE(role IN ('owner','admin'),false);
END $admin$;
ALTER FUNCTION security.catalog_restriction_administrator() OWNER TO nessie_policy_broker_owner;
REVOKE ALL ON FUNCTION security.catalog_restriction_administrator() FROM PUBLIC;

GRANT SELECT(id,organization_id,team_id,visibility,status,isolation_state,data_kind,control_provenance_digest)
 ON public.mcp_catalog_entries TO nessie_policy_broker_owner;
CREATE POLICY original_public_catalog_metadata ON public.mcp_catalog_entries FOR SELECT TO nessie_policy_broker_owner
 USING(security.catalog_restriction_source() IS NOT NULL AND organization_id IS NULL AND team_id IS NULL
  AND visibility='public' AND status='published' AND isolation_state='active' AND data_kind='PLATFORM_DESCRIPTOR'
  AND control_provenance_digest ~ '^[0-9a-f]{64}$');

CREATE FUNCTION security.catalog_restriction_public_descriptor(target uuid) RETURNS boolean
LANGUAGE sql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $descriptor$
 SELECT COALESCE(EXISTS(SELECT 1 FROM public.mcp_catalog_entries c WHERE c.id=target
  AND c.organization_id IS NULL AND c.team_id IS NULL AND c.visibility='public' AND c.status='published'
  AND c.isolation_state='active' AND c.data_kind='PLATFORM_DESCRIPTOR'
  AND c.control_provenance_digest ~ '^[0-9a-f]{64}$'),false)
$descriptor$;
ALTER FUNCTION security.catalog_restriction_public_descriptor(uuid) OWNER TO nessie_policy_broker_owner;
REVOKE ALL ON FUNCTION security.catalog_restriction_public_descriptor(uuid) FROM PUBLIC;

GRANT SELECT(organization_id,catalog_entry_id),DELETE ON public.mcp_catalog_organization_locks TO nessie_policy_broker_owner;
GRANT INSERT(id,organization_id,catalog_entry_id,locked_at,locked_by)
 ON public.mcp_catalog_organization_locks TO nessie_policy_broker_owner;
CREATE POLICY original_catalog_restriction_read ON public.mcp_catalog_organization_locks
 FOR SELECT TO nessie_policy_broker_owner USING(organization_id::text=security.current_control()->>'organizationId'
  AND security.catalog_restriction_source() IS NOT NULL
  AND security.catalog_restriction_public_descriptor(catalog_entry_id));
CREATE POLICY original_catalog_restriction_insert ON public.mcp_catalog_organization_locks
 FOR INSERT TO nessie_policy_broker_owner WITH CHECK(organization_id::text=security.current_control()->>'organizationId'
  AND locked_by::text=security.current_control()->>'principalId' AND security.catalog_restriction_administrator()
  AND security.catalog_restriction_public_descriptor(catalog_entry_id));
CREATE POLICY original_catalog_restriction_delete ON public.mcp_catalog_organization_locks
 FOR DELETE TO nessie_policy_broker_owner USING(organization_id::text=security.current_control()->>'organizationId'
  AND security.catalog_restriction_administrator() AND security.catalog_restriction_public_descriptor(catalog_entry_id));
CREATE POLICY original_catalog_restriction_session_lock ON public.auth_sessions TO nessie_policy_broker_owner
 USING(security.current_control()->>'operation'='policy_set_org_public_catalog_restriction'
  AND id::text=security.current_control()->>'authorityRef' AND user_id::text=security.current_control()->>'principalId'
  AND scope_generation::text=security.current_control()->>'authorityFence' AND revoked_at IS NULL)
 WITH CHECK(false);

-- Class O has an explicit stable organization reference, not a content owner
-- Team. Retain only actual public descriptors and stable author attribution.
CREATE OR REPLACE FUNCTION security.valid_mcp_catalog_organization_locks_references(r jsonb) RETURNS boolean
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(EXISTS(SELECT 1 FROM public.organizations o WHERE o.id::text=r->>'organization_id')
  AND EXISTS(SELECT 1 FROM public.mcp_catalog_organization_locks l JOIN public.users u ON u.id=l.locked_by
   WHERE l.id::text=r->>'id' AND l.organization_id::text=r->>'organization_id'
    AND l.catalog_entry_id::text=r->>'catalog_entry_id')
  AND EXISTS(SELECT 1 FROM public.mcp_catalog_entries c WHERE c.id::text=r->>'catalog_entry_id'
   AND c.organization_id IS NULL AND c.team_id IS NULL AND c.visibility='public' AND c.status='published'
   AND c.isolation_state='active' AND c.data_kind='PLATFORM_DESCRIPTOR'
   AND c.control_provenance_digest ~ '^[0-9a-f]{64}$'),false)
$references$;
GRANT SELECT(visibility,status) ON public.mcp_catalog_entries TO nessie_reference_guard_owner;
-- Original author attribution comes from the exact stored class-O row. Keep
-- the immutable enforcer/reverse-guard projection contract unchanged.
GRANT SELECT(locked_by) ON public.mcp_catalog_organization_locks TO nessie_reference_guard_owner;

ALTER FUNCTION security.policy_get_effective_org_policy(jsonb) RENAME TO policy_access_decisions_v1;
REVOKE ALL ON FUNCTION security.policy_access_decisions_v1(jsonb) FROM PUBLIC,nessie_policy_control;
UPDATE security.protected_catalogue SET object_name='policy_access_decisions_v1'
 WHERE schema_name='security' AND object_kind='function' AND object_name='policy_get_effective_org_policy' AND signature='3802';

CREATE FUNCTION security.policy_get_effective_org_policy(input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $read$
DECLARE control jsonb;original jsonb;ids uuid[];decisions jsonb;
BEGIN
 IF input->>'purpose' IS DISTINCT FROM 'catalog_restrictions' THEN RETURN security.policy_access_decisions_v1(input); END IF;
 control:=security.require_control(input,'policy_get_effective_org_policy','nessie_policy_control');
 PERFORM security.dispatch_exact_input(input,ARRAY['purpose','catalogEntryIds']);
 IF jsonb_typeof(input->'catalogEntryIds') IS DISTINCT FROM 'array'
  OR jsonb_array_length(input->'catalogEntryIds') NOT BETWEEN 1 AND 100
  OR EXISTS(SELECT 1 FROM jsonb_array_elements(input->'catalogEntryIds') v
   WHERE jsonb_typeof(v)<>'string' OR v#>>'{}' !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$') THEN
  RAISE EXCEPTION 'Original public catalogue restriction refused' USING ERRCODE='42501'; END IF;
 SELECT array_agg(v.value::uuid ORDER BY v.ordinality) INTO ids
  FROM jsonb_array_elements_text(input->'catalogEntryIds') WITH ORDINALITY v(value,ordinality);
 IF cardinality(ids)<>(SELECT count(DISTINCT id) FROM unnest(ids) id) THEN
  RAISE EXCEPTION 'Original public catalogue restriction refused' USING ERRCODE='42501'; END IF;
 original:=security.catalog_restriction_source();
 IF original IS NULL OR EXISTS(SELECT 1 FROM unnest(ids) id WHERE NOT security.catalog_restriction_public_descriptor(id)) THEN
  RAISE EXCEPTION 'Original public catalogue restriction refused' USING ERRCODE='42501'; END IF;
 SELECT jsonb_agg(jsonb_build_object('catalogEntryId',v.id,'locked',EXISTS(
  SELECT 1 FROM public.mcp_catalog_organization_locks l WHERE l.organization_id=(control->>'organizationId')::uuid
   AND l.catalog_entry_id=v.id)) ORDER BY v.ordinality) INTO decisions FROM unnest(ids) WITH ORDINALITY v(id,ordinality);
 IF security.catalog_restriction_source() IS DISTINCT FROM original
  OR EXISTS(SELECT 1 FROM unnest(ids) id WHERE NOT security.catalog_restriction_public_descriptor(id)) THEN
  RAISE EXCEPTION 'Original public catalogue restriction refused' USING ERRCODE='42501'; END IF;
 RETURN jsonb_build_object('decisions',decisions);
EXCEPTION WHEN data_exception THEN
 RAISE EXCEPTION 'Original public catalogue restriction refused' USING ERRCODE='42501';
END $read$;
ALTER FUNCTION security.policy_get_effective_org_policy(jsonb) OWNER TO nessie_policy_broker_owner;
REVOKE ALL ON FUNCTION security.policy_get_effective_org_policy(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.policy_get_effective_org_policy(jsonb) TO nessie_policy_control;

CREATE FUNCTION security.policy_set_org_public_catalog_restriction(input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $write$
DECLARE control jsonb:=security.require_control(input,'policy_set_org_public_catalog_restriction','nessie_policy_control');
 original jsonb;target uuid;
BEGIN
 PERFORM security.dispatch_exact_input(input,ARRAY['catalogEntryId','locked']);
 IF jsonb_typeof(input->'catalogEntryId') IS DISTINCT FROM 'string'
  OR input->>'catalogEntryId' !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
  OR jsonb_typeof(input->'locked') IS DISTINCT FROM 'boolean' OR NOT security.catalog_restriction_administrator() THEN
  RAISE EXCEPTION 'Original public catalogue restriction refused' USING ERRCODE='42501'; END IF;
 target:=(input->>'catalogEntryId')::uuid;original:=security.catalog_restriction_source();
 IF NOT security.catalog_restriction_public_descriptor(target) THEN
  RAISE EXCEPTION 'Original public catalogue restriction refused' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('nessie:catalog-restriction:'||(control->>'organizationId')||':'||target::text,0));
 PERFORM 1 FROM public.auth_sessions s WHERE s.id=(control->>'authorityRef')::uuid
  AND s.user_id=(control->>'principalId')::uuid AND s.scope_generation=(control->>'authorityFence')::bigint
  AND s.revoked_at IS NULL FOR SHARE;
 IF NOT FOUND OR security.catalog_restriction_source() IS DISTINCT FROM original
  OR NOT security.catalog_restriction_administrator() OR NOT security.catalog_restriction_public_descriptor(target) THEN
  RAISE EXCEPTION 'Original public catalogue restriction refused' USING ERRCODE='42501'; END IF;
 IF (input->>'locked')::boolean THEN
  INSERT INTO public.mcp_catalog_organization_locks(id,organization_id,catalog_entry_id,locked_at,locked_by)
   VALUES(gen_random_uuid(),(control->>'organizationId')::uuid,target,clock_timestamp(),(control->>'principalId')::uuid)
   ON CONFLICT(organization_id,catalog_entry_id) DO NOTHING;
 ELSE
  DELETE FROM public.mcp_catalog_organization_locks l WHERE l.organization_id=(control->>'organizationId')::uuid
   AND l.catalog_entry_id=target;
 END IF;
 IF security.catalog_restriction_source() IS DISTINCT FROM original OR NOT security.catalog_restriction_administrator()
  OR NOT security.catalog_restriction_public_descriptor(target) THEN
  RAISE EXCEPTION 'Original public catalogue restriction refused' USING ERRCODE='42501'; END IF;
 RETURN jsonb_build_object('catalogEntryId',target,'locked',(input->>'locked')::boolean);
EXCEPTION WHEN data_exception THEN
 RAISE EXCEPTION 'Original public catalogue restriction refused' USING ERRCODE='42501';
END $write$;
ALTER FUNCTION security.policy_set_org_public_catalog_restriction(jsonb) OWNER TO nessie_policy_broker_owner;
REVOKE ALL ON FUNCTION security.policy_set_org_public_catalog_restriction(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.policy_set_org_public_catalog_restriction(jsonb) TO nessie_policy_control;

INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,signature,definition_digest,privilege_digest)
 SELECT 'security',p.proname,'function',p.proargtypes::text,security.function_contract_digest(p.oid),
  encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex') FROM pg_proc p
 JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security' AND p.proname IN
 ('catalog_restriction_source','catalog_restriction_administrator','catalog_restriction_public_descriptor',
  'policy_access_decisions_v1','policy_get_effective_org_policy','policy_set_org_public_catalog_restriction',
  'valid_mcp_catalog_organization_locks_references','dispatch_exact_input')
 ON CONFLICT(schema_name,object_name,object_kind,signature) DO UPDATE
 SET definition_digest=EXCLUDED.definition_digest,privilege_digest=EXCLUDED.privilege_digest;
SELECT security.record_table_contracts('public',ARRAY['mcp_catalog_entries','mcp_catalog_organization_locks','auth_sessions']);
