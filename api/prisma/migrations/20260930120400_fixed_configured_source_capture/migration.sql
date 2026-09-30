-- A source envelope is changed only by one original-authority operation in its actual transaction.
CREATE TABLE security.source_capture_permits (
 nonce uuid PRIMARY KEY, table_name text NOT NULL, source_id uuid NOT NULL, generation bigint NOT NULL,
 organization_id uuid NOT NULL, team_id uuid NOT NULL, principal_id uuid NOT NULL,
 grant_id uuid NOT NULL REFERENCES security.source_authority_grants(id), grant_fence text NOT NULL,
 backend_pid integer NOT NULL, full_xid text NOT NULL, expires_at timestamptz NOT NULL
);
ALTER TABLE security.source_capture_permits OWNER TO nessie_data_owner;
ALTER TABLE security.source_capture_permits ENABLE ROW LEVEL SECURITY;
ALTER TABLE security.source_capture_permits FORCE ROW LEVEL SECURITY;
REVOKE ALL ON security.source_capture_permits FROM PUBLIC;
GRANT SELECT ON security.source_capture_permits TO nessie_scope_verifier,nessie_auth_broker_owner;
GRANT INSERT ON security.source_capture_permits TO nessie_auth_broker_owner;
CREATE POLICY fixed_private_read ON security.source_capture_permits FOR SELECT
 TO nessie_scope_verifier,nessie_auth_broker_owner USING(true);
CREATE POLICY fixed_private_capture ON security.source_capture_permits FOR INSERT
 TO nessie_auth_broker_owner WITH CHECK(true);
INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,model_class)
 VALUES('security','source_capture_permits','table','I');

CREATE FUNCTION security.auth_source_capture_permitted(table_name text,old_row jsonb,new_row jsonb) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $permitted$
DECLARE control jsonb := security.current_control(); permit security.source_capture_permits;
BEGIN
 IF control IS NULL OR control->>'operation'<>'auth_capture_source_authority'
  OR old_row-ARRAY['source_authority_ref','source_authority_fence']
    IS DISTINCT FROM new_row-ARRAY['source_authority_ref','source_authority_fence'] THEN RETURN false; END IF;
 SELECT p.* INTO permit FROM security.source_capture_permits p
  WHERE p.nonce=(control->>'nonce')::uuid AND p.table_name=auth_source_capture_permitted.table_name
   AND p.source_id::text=new_row->>'id' AND p.generation::text=new_row->>'source_authority_generation'
   AND p.organization_id::text=new_row->>'organization_id' AND p.team_id::text=new_row->>'team_id'
   AND p.principal_id::text=control->>'principalId' AND p.grant_id::text=new_row->>'source_authority_ref'
   AND p.grant_fence=new_row->>'source_authority_fence' AND p.backend_pid=pg_backend_pid()
   AND p.full_xid=pg_current_xact_id()::text AND p.expires_at>statement_timestamp();
 RETURN permit.nonce IS NOT NULL AND new_row->>'isolation_state'='active'
  AND EXISTS(SELECT 1 FROM security.source_authority_grants g WHERE g.id=permit.grant_id
   AND g.grant_fence=permit.grant_fence AND g.organization_id=permit.organization_id AND g.team_id=permit.team_id
   AND g.principal_id=permit.principal_id::text AND g.mode='configured' AND g.source_ref=permit.source_id
   AND g.source_generation=permit.generation AND security.configured_source_table(g.source_kind)=permit.table_name
   AND g.revoked_at IS NULL);
EXCEPTION WHEN data_exception OR invalid_text_representation THEN RETURN false;
END $permitted$;
ALTER FUNCTION security.auth_source_capture_permitted(text,jsonb,jsonb) OWNER TO nessie_scope_verifier;
REVOKE ALL ON FUNCTION security.auth_source_capture_permitted(text,jsonb,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.auth_source_capture_permitted(text,jsonb,jsonb)
 TO nessie_reference_guard_owner,nessie_auth_broker_owner;

-- These are actor references only. They cannot hydrate a run, agent or source body.
GRANT SELECT(id,organization_id,team_id,isolation_state,owner_user_id)
 ON public.agents TO nessie_scope_verifier;
GRANT SELECT(id,organization_id,team_id,isolation_state,principal_user_id) ON public.runs TO nessie_scope_verifier;
GRANT SELECT(agent_id,workflow_installation_id) ON public.agent_triggers TO nessie_scope_verifier;
CREATE POLICY private_source_actor ON public.agents FOR SELECT TO nessie_scope_verifier USING(true);
CREATE POLICY private_source_actor ON public.runs FOR SELECT TO nessie_scope_verifier USING(true);

CREATE FUNCTION security.configured_source_actor(kind text,source_id uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $actor$
DECLARE actor uuid; metadata jsonb := security.configured_source_metadata(kind,source_id);
BEGIN
 IF metadata IS NULL THEN RETURN NULL; END IF;
 IF kind='agent_trigger' THEN
  SELECT COALESCE(a.owner_user_id,CASE WHEN w.created_by_actor_type='user' THEN w.created_by_actor_id::uuid END) INTO actor
   FROM public.agent_triggers t LEFT JOIN public.agents a ON a.id=t.agent_id
    AND a.organization_id=t.organization_id AND a.team_id=t.team_id AND a.isolation_state='active'
   LEFT JOIN public.workflow_installations w ON w.id=t.workflow_installation_id
    AND w.organization_id=t.organization_id AND w.team_id=t.team_id AND w.isolation_state='active'
   WHERE t.id=source_id;
 ELSIF kind='agent_reminder' THEN
  SELECT r.principal_user_id INTO actor FROM public.agent_reminders s JOIN public.runs r ON r.id=s.created_by_run_id
   AND r.organization_id=s.organization_id AND r.team_id=s.team_id AND r.isolation_state='active' WHERE s.id=source_id;
 ELSE actor := (metadata->>'authorizerUserId')::uuid;
 END IF;
 RETURN actor;
EXCEPTION WHEN data_exception OR invalid_text_representation THEN RETURN NULL;
END $actor$;
ALTER FUNCTION security.configured_source_actor(text,uuid) OWNER TO nessie_scope_verifier;
REVOKE ALL ON FUNCTION security.configured_source_actor(text,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.configured_source_actor(text,uuid) TO nessie_auth_broker_owner;

CREATE FUNCTION security.auth_original_source_binding() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $binding$
DECLARE control jsonb := security.current_control(); scope jsonb; binding jsonb; original jsonb;
BEGIN
 IF control IS NULL OR control->>'operation'<>'auth_capture_source_authority' THEN RETURN NULL; END IF;
 IF control->>'kind'='interactive_session' THEN
  scope := security.inspect_current_session();
  IF scope IS NULL THEN RETURN NULL; END IF;
  binding := security.session_source_metadata(scope);
  RETURN binding || jsonb_build_object('issuing_authority_kind','human_session',
   'issuing_authority_ref',scope->>'authorityRef','issuing_authority_fence',scope->>'authorityFence',
   'organization_role',COALESCE(control->>'uoaOrganizationRole',scope->>'localOrganizationRole'));
 ELSIF control->>'kind'='credential_authority' THEN
  scope := jsonb_build_object('authorityKind',control->>'issuerId','principalKind','user',
   'principalId',control->>'principalId','subjectVersion',control->>'subjectVersion',
   'organizationId',control->>'organizationId','teamId',control->>'teamId',
   'authorityRef',control->>'authorityRef','authorityFence',control->>'authorityFence',
   'externalOrganizationId',control->>'externalOrganizationId','externalTeamId',control->>'externalTeamId');
  binding := security.credential_source_metadata(scope);
  IF binding IS NULL OR COALESCE(binding->>'uoa_subject','')<>COALESCE(control->>'uoaSubject','')
   OR COALESCE(binding->>'uoa_token_version','')<>COALESCE(control->>'uoaTokenVersion','') THEN RETURN NULL; END IF;
  RETURN binding || jsonb_build_object('issuing_authority_kind',scope->>'authorityKind',
   'issuing_authority_ref',scope->>'authorityRef','issuing_authority_fence',scope->>'authorityFence',
   'organization_role',control->>'uoaOrganizationRole');
 ELSIF control->>'kind' IN ('job_receipt','sweep_receipt') THEN
  IF to_regprocedure('security.claim_control_source_metadata(jsonb)') IS NULL THEN RETURN NULL; END IF;
  original := security.claim_control_source_metadata(control);
  IF original IS NULL OR original->>'principalKind'<>'user' THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('principal_id',original->>'principalId','subject_version',original->>'subjectVersion',
   'organization_id',original->>'organizationId','team_id',original->>'teamId',
   'external_org_id',original->>'externalOrganizationId','external_team_id',original->>'externalTeamId',
   'uoa_subject',original->>'uoaSubject','uoa_token_version',original->>'uoaTokenVersion',
   'issuing_authority_kind',original->>'issuingAuthorityKind','issuing_authority_ref',original->>'issuingAuthorityRef',
   'issuing_authority_fence',original->>'issuingAuthorityFence',
   'organization_role',COALESCE(control->>'uoaOrganizationRole',original->>'localOrganizationRole'));
 END IF;
 RETURN NULL;
END $binding$;
ALTER FUNCTION security.auth_original_source_binding() OWNER TO nessie_scope_verifier;
REVOKE ALL ON FUNCTION security.auth_original_source_binding() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.auth_original_source_binding() TO nessie_auth_broker_owner;

DO $capture_grants$
DECLARE table_name text;
BEGIN
 FOREACH table_name IN ARRAY ARRAY['agent_triggers','workflow_installations','outcome_jobs','task_sets','agent_todos',
  'agent_reminders','agent_ticket_work','gmail_draft_actions','dashboard_data_sources','board_sources','comms_connections',
  'comms_endpoints','comms_meta_page_connections','product_integration_runs','product_team_enablements',
  'executor_standing_policies','mailbox_send_actions'] LOOP
  EXECUTE format('GRANT SELECT(id,organization_id,team_id,isolation_state,source_authority_generation,
   source_authority_ref,source_authority_fence),UPDATE(source_authority_ref,source_authority_fence)
   ON public.%I TO nessie_auth_broker_owner',table_name);
  EXECUTE format('CREATE POLICY fixed_source_capture ON public.%I TO nessie_auth_broker_owner
   USING(security.current_control()->>''operation''=''auth_capture_source_authority''
    AND organization_id::text=security.current_control()->>''organizationId''
    AND team_id::text=security.current_control()->>''teamId'' AND isolation_state=''active'')
   WITH CHECK(security.current_control()->>''operation''=''auth_capture_source_authority''
    AND organization_id::text=security.current_control()->>''organizationId''
    AND team_id::text=security.current_control()->>''teamId'' AND isolation_state=''active'')',table_name);
 END LOOP;
END $capture_grants$;

CREATE FUNCTION security.auth_capture_source_authority(input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $capture$
DECLARE control jsonb := security.require_control(input,'auth_capture_source_authority','nessie_auth_control');
 source jsonb; binding jsonb; table_name text; actor uuid; grant_row security.source_authority_grants; changed integer;
BEGIN
 IF input-'_controlAssertion'-ARRAY['kind','sourceId','sourceGeneration']<>'{}'::jsonb
  OR EXISTS(SELECT 1 FROM unnest(ARRAY['kind','sourceId','sourceGeneration']) key
    WHERE jsonb_typeof(input->key) IS DISTINCT FROM 'string') OR input->>'sourceGeneration' !~ '^[1-9][0-9]{0,18}$'
  THEN RAISE EXCEPTION 'Source capture input refused' USING ERRCODE='42501'; END IF;
 table_name := security.configured_source_table(input->>'kind');
 IF table_name IS NULL THEN RAISE EXCEPTION 'Source kind refused' USING ERRCODE='42501'; END IF;
 binding := security.auth_original_source_binding();
 IF binding IS NULL OR binding->>'principal_id' IS DISTINCT FROM control->>'principalId'
  OR binding->>'subject_version' IS DISTINCT FROM control->>'subjectVersion'
  OR binding->>'organization_id' IS DISTINCT FROM control->>'organizationId'
  OR binding->>'team_id' IS DISTINCT FROM control->>'teamId' THEN
  RAISE EXCEPTION 'Original source authority refused' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('nessie.source.capture:' || (control->>'organizationId')
  || ':' || (control->>'teamId') || ':' || (input->>'kind') || ':' || (input->>'sourceId'),0));
 source := security.configured_source_metadata(input->>'kind',(input->>'sourceId')::uuid);
 IF source IS NULL OR source->>'organizationId' IS DISTINCT FROM control->>'organizationId'
  OR source->>'teamId' IS DISTINCT FROM control->>'teamId'
  OR source->>'generation' IS DISTINCT FROM input->>'sourceGeneration' OR NOT (source->>'active')::boolean
  THEN RETURN NULL; END IF;
 actor := security.configured_source_actor(input->>'kind',(input->>'sourceId')::uuid);
 IF actor::text IS DISTINCT FROM control->>'principalId'
  AND COALESCE(binding->>'organization_role','') NOT IN ('owner','admin') THEN
  RAISE EXCEPTION 'Source authorizer refused' USING ERRCODE='42501'; END IF;
 SELECT g.* INTO grant_row FROM security.source_authority_grants g
  WHERE g.id=(source->>'sourceAuthorityRef')::uuid AND g.grant_fence=source->>'sourceAuthorityFence'
   AND g.mode='configured' AND g.source_kind=input->>'kind' AND g.source_ref=(input->>'sourceId')::uuid
   AND g.source_generation=(input->>'sourceGeneration')::bigint AND g.organization_id=(control->>'organizationId')::uuid
   AND g.team_id=(control->>'teamId')::uuid AND g.principal_id=control->>'principalId'
   AND g.subject_version::text=control->>'subjectVersion' AND g.revoked_at IS NULL
   AND g.issuing_authority_kind=binding->>'issuing_authority_kind'
   AND g.issuing_authority_ref::text=binding->>'issuing_authority_ref'
   AND g.issuing_authority_fence=binding->>'issuing_authority_fence'
   AND COALESCE(g.uoa_subject,'')=COALESCE(binding->>'uoa_subject','')
   AND COALESCE(g.uoa_token_version::text,'')=COALESCE(binding->>'uoa_token_version','');
 IF grant_row.id IS NOT NULL THEN
  RETURN jsonb_build_object('id',grant_row.id,'kind',grant_row.source_kind,'fence',grant_row.grant_fence,
   'authorizerUserId',grant_row.authorizer_user_id);
 END IF;
 INSERT INTO security.source_authority_grants(organization_id,team_id,mode,principal_kind,principal_id,subject_version,
  authorizer_user_id,source_kind,source_ref,source_generation,issuing_authority_kind,issuing_authority_ref,
  issuing_authority_fence,external_org_id,external_team_id,uoa_subject,uoa_token_version)
 VALUES((control->>'organizationId')::uuid,(control->>'teamId')::uuid,'configured','user',control->>'principalId',
  (control->>'subjectVersion')::bigint,(control->>'principalId')::uuid,input->>'kind',(input->>'sourceId')::uuid,
  (input->>'sourceGeneration')::bigint,binding->>'issuing_authority_kind',(binding->>'issuing_authority_ref')::uuid,
  binding->>'issuing_authority_fence',binding->>'external_org_id',binding->>'external_team_id',binding->>'uoa_subject',
  (binding->>'uoa_token_version')::bigint) RETURNING * INTO grant_row;
 INSERT INTO security.source_capture_permits VALUES((control->>'nonce')::uuid,table_name,grant_row.source_ref,
  grant_row.source_generation,grant_row.organization_id,grant_row.team_id,grant_row.authorizer_user_id,
  grant_row.id,grant_row.grant_fence,pg_backend_pid(),pg_current_xact_id()::text,
  to_timestamp((control->>'expiresAt')::double precision/1000));
 -- table_name is emitted solely by the compiled 17-kind switch, never caller SQL or a supplied table.
 EXECUTE format('UPDATE public.%I SET source_authority_ref=$1,source_authority_fence=$2
  WHERE id=$3 AND organization_id=$4 AND team_id=$5 AND source_authority_generation=$6 AND isolation_state=''active''',table_name)
  USING grant_row.id,grant_row.grant_fence,grant_row.source_ref,grant_row.organization_id,grant_row.team_id,grant_row.source_generation;
 GET DIAGNOSTICS changed=ROW_COUNT;
 source := security.configured_source_metadata(grant_row.source_kind,grant_row.source_ref);
 IF changed<>1 OR source->>'sourceAuthorityRef' IS DISTINCT FROM grant_row.id::text
  OR source->>'sourceAuthorityFence' IS DISTINCT FROM grant_row.grant_fence OR NOT (source->>'active')::boolean THEN
  RAISE EXCEPTION 'Source changed during capture' USING ERRCODE='42501'; END IF;
 RETURN jsonb_build_object('id',grant_row.id,'kind',grant_row.source_kind,'fence',grant_row.grant_fence,
  'authorizerUserId',grant_row.authorizer_user_id);
END $capture$;
ALTER FUNCTION security.auth_capture_source_authority(jsonb) OWNER TO nessie_auth_broker_owner;
REVOKE ALL ON FUNCTION security.auth_capture_source_authority(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.auth_capture_source_authority(jsonb) TO nessie_auth_control;

INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,signature,definition_digest,privilege_digest)
SELECT 'security',p.proname,'function',p.proargtypes::text,security.function_contract_digest(p.oid),
 encode(public.digest(COALESCE(p.proacl::text,'') || ':' || p.proowner::text,'sha256'),'hex')
FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security'
 AND p.proname IN ('auth_source_capture_permitted','configured_source_actor','auth_original_source_binding',
  'auth_capture_source_authority');
SELECT security.record_table_contracts('security',ARRAY['source_capture_permits']);
SELECT security.record_table_contracts('public',ARRAY['agents','runs','agent_triggers','workflow_installations',
 'outcome_jobs','task_sets','agent_todos','agent_reminders','agent_ticket_work','gmail_draft_actions',
 'dashboard_data_sources','board_sources','comms_connections','comms_endpoints','comms_meta_page_connections',
 'product_integration_runs','product_team_enablements','executor_standing_policies','mailbox_send_actions']);
