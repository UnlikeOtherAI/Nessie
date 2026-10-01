-- Retrying person supplies a new original source without rewriting the
-- actual starter or origin of the terminal run being retried.
DO $predecessor$ BEGIN
 IF (SELECT encode(public.digest(prosrc,'sha256'),'hex') FROM pg_proc
   WHERE oid='security.source_snapshot_permitted(text,jsonb)'::regprocedure)
  IS DISTINCT FROM '9836d73ad1909fa5931352bc8cab31bcb760b946bc8057070e9cedf631b426a9' THEN
  RAISE EXCEPTION 'Original source snapshot contract changed' USING ERRCODE='23514';
 END IF;
END $predecessor$;
GRANT SELECT(installation_id,status,started_by_actor_id,started_by_actor_type,
 origin_channel_id,origin_thread_id,origin_message_id,reply_root_message_id,trigger_id,trigger_delivery_id)
 ON public.workflow_runs TO nessie_scope_verifier;
CREATE OR REPLACE FUNCTION security.source_snapshot_permitted(table_name text,incoming jsonb) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $snapshot$
DECLARE scope jsonb := security.verified_scope(); grant_row security.source_authority_grants;
 binding jsonb; source jsonb; parent_ok boolean;
BEGIN
 IF scope IS NULL OR table_name NOT IN ('agent_delegations','agent_trigger_deliveries','agent_mailbox_messages',
  'run_thread_pending_messages','comms_subscriptions','comms_contact_identities','workflow_runs',
  'execution_environment_instances') OR incoming->>'organization_id' IS DISTINCT FROM scope->>'organizationId'
  OR incoming->>'team_id' IS DISTINCT FROM scope->>'teamId' THEN RETURN false; END IF;
 SELECT g.* INTO grant_row FROM security.source_authority_grants g
  WHERE g.id=(incoming->>'source_authority_ref')::uuid AND g.grant_fence=incoming->>'source_authority_fence'
  AND g.organization_id::text=scope->>'organizationId' AND g.team_id::text=scope->>'teamId'
  AND g.principal_kind=scope->>'principalKind' AND g.principal_id=scope->>'principalId'
  AND g.subject_version::text=scope->>'subjectVersion'
  AND COALESCE(g.external_org_id,'')=COALESCE(scope->>'externalOrganizationId','')
  AND COALESCE(g.external_team_id,'')=COALESCE(scope->>'externalTeamId','');
 IF grant_row.id IS NULL OR grant_row.mode='mechanical' OR grant_row.principal_kind<>'user'
  OR NOT security.source_authority_active(grant_row.id,grant_row.grant_fence,grant_row.organization_id,
   grant_row.team_id,grant_row.principal_kind,grant_row.principal_id,grant_row.subject_version::text) THEN RETURN false; END IF;
 IF scope->>'authorityKind' IN ('job_claim','sweep_claim') THEN
  IF scope->>'sourceAuthorityRef' IS DISTINCT FROM grant_row.id::text
   OR scope->>'sourceAuthorityFence' IS DISTINCT FROM grant_row.grant_fence THEN RETURN false; END IF;
 ELSIF scope->>'authorityKind' IN ('human_session','agent_credential','voice_credential') THEN
  IF grant_row.mode<>'interactive' OR grant_row.issuing_authority_kind IS DISTINCT FROM scope->>'authorityKind'
   OR grant_row.issuing_authority_ref::text IS DISTINCT FROM scope->>'authorityRef'
   OR grant_row.issuing_authority_fence IS DISTINCT FROM scope->>'authorityFence' THEN RETURN false; END IF;
  IF scope->>'authorityKind'='human_session' THEN binding := security.session_source_metadata(scope);
  ELSE binding := security.credential_source_metadata(scope); END IF;
  IF binding IS NULL OR grant_row.uoa_subject IS DISTINCT FROM binding->>'uoa_subject'
   OR grant_row.uoa_token_version::text IS DISTINCT FROM binding->>'uoa_token_version' THEN RETURN false; END IF;
 ELSE RETURN false; END IF;
 -- An own-terminal commit permit must never authorize another generative child.
 IF grant_row.mode='configured' THEN
  source := security.configured_source_metadata(grant_row.source_kind,grant_row.source_ref);
  IF source IS NULL OR source->>'generation' IS DISTINCT FROM grant_row.source_generation::text
   OR NOT COALESCE((source->>'active')::boolean,false) THEN RETURN false; END IF;
 END IF;
 CASE table_name
 WHEN 'agent_delegations' THEN
  RETURN incoming->>'requesting_user_id'=grant_row.authorizer_user_id::text;
 WHEN 'agent_trigger_deliveries' THEN
  IF grant_row.mode='configured' AND (grant_row.source_kind<>'agent_trigger'
   OR incoming->>'trigger_id'<>grant_row.source_ref::text) THEN RETURN false; END IF;
  RETURN true;
 WHEN 'run_thread_pending_messages' THEN
  IF incoming->>'principal_user_id' IS DISTINCT FROM grant_row.authorizer_user_id::text THEN RETURN false; END IF;
  IF incoming->>'trigger_delivery_id' IS NOT NULL THEN
   SELECT EXISTS(SELECT 1 FROM public.agent_trigger_deliveries d
    WHERE d.id=(incoming->>'trigger_delivery_id')::uuid AND d.organization_id=grant_row.organization_id
    AND d.team_id=grant_row.team_id AND d.isolation_state='active' AND d.source_authority_ref=grant_row.id
    AND d.source_authority_fence=grant_row.grant_fence) INTO parent_ok;
   IF NOT parent_ok THEN RETURN false; END IF;
  END IF;
  IF incoming->>'mailbox_message_id' IS NOT NULL THEN
   SELECT EXISTS(SELECT 1 FROM public.agent_mailbox_messages m
    WHERE m.id=(incoming->>'mailbox_message_id')::uuid AND m.organization_id=grant_row.organization_id
    AND m.team_id=grant_row.team_id AND m.isolation_state='active' AND m.source_authority_ref=grant_row.id
    AND m.source_authority_fence=grant_row.grant_fence) INTO parent_ok;
   IF NOT parent_ok THEN RETURN false; END IF;
  END IF;
  RETURN true;
 WHEN 'workflow_runs' THEN
  IF incoming->>'retried_from_workflow_run_id' IS NOT NULL THEN
   -- A retry has its own original human source; its historical starter must
   -- match the actual terminal parent rather than the retrying authorizer.
   IF scope->>'authorityKind'<>'human_session' OR grant_row.mode<>'interactive'
    OR incoming->>'retried_by_actor_type' IS DISTINCT FROM 'user'
    OR incoming->>'retried_by_actor_id' IS DISTINCT FROM grant_row.authorizer_user_id::text
    OR incoming->>'retried_at' IS NULL THEN RETURN false; END IF;
   -- Structural parent updates and deletes use this existing exact-Team lock.
   PERFORM pg_advisory_xact_lock(hashtextextended('nessie.parent.metadata.v1:'||
    grant_row.organization_id::text||':'||grant_row.team_id::text,2300));
   SELECT EXISTS(SELECT 1 FROM public.workflow_runs w
    WHERE w.id=(incoming->>'retried_from_workflow_run_id')::uuid
     AND w.id::text IS DISTINCT FROM incoming->>'id'
     AND w.organization_id=grant_row.organization_id AND w.team_id=grant_row.team_id
     AND w.isolation_state='active' AND w.status IN ('completed','failed','cancelled')
     AND w.installation_id::text IS NOT DISTINCT FROM incoming->>'installation_id'
     AND w.started_by_actor_id IS NOT DISTINCT FROM incoming->>'started_by_actor_id'
     AND w.started_by_actor_type::text IS NOT DISTINCT FROM incoming->>'started_by_actor_type'
     AND w.origin_channel_id::text IS NOT DISTINCT FROM incoming->>'origin_channel_id'
     AND w.origin_thread_id::text IS NOT DISTINCT FROM incoming->>'origin_thread_id'
     AND w.origin_message_id::text IS NOT DISTINCT FROM incoming->>'origin_message_id'
     AND w.reply_root_message_id::text IS NOT DISTINCT FROM incoming->>'reply_root_message_id'
     AND w.trigger_id::text IS NOT DISTINCT FROM incoming->>'trigger_id'
     AND w.trigger_delivery_id::text IS NOT DISTINCT FROM incoming->>'trigger_delivery_id') INTO parent_ok;
   RETURN parent_ok;
  END IF;
  IF incoming->>'retried_by_actor_id' IS NOT NULL OR incoming->>'retried_by_actor_type' IS NOT NULL
   OR incoming->>'retried_at' IS NOT NULL THEN RETURN false; END IF;
  IF incoming->>'started_by_actor_type'='user'
   AND incoming->>'started_by_actor_id' IS DISTINCT FROM grant_row.authorizer_user_id::text THEN RETURN false; END IF;
  IF grant_row.mode='configured' AND grant_row.source_kind='workflow_installation'
   AND incoming->>'installation_id' IS DISTINCT FROM grant_row.source_ref::text THEN RETURN false; END IF;
  IF incoming->>'trigger_delivery_id' IS NOT NULL THEN
   SELECT EXISTS(SELECT 1 FROM public.agent_trigger_deliveries d
    WHERE d.id=(incoming->>'trigger_delivery_id')::uuid AND d.organization_id=grant_row.organization_id
    AND d.team_id=grant_row.team_id AND d.isolation_state='active' AND d.source_authority_ref=grant_row.id
    AND d.source_authority_fence=grant_row.grant_fence) INTO parent_ok;
   IF NOT parent_ok THEN RETURN false; END IF;
  END IF;
  RETURN true;
 WHEN 'execution_environment_instances' THEN
  IF incoming->>'launched_by_actor_type'='user'
   AND incoming->>'launched_by_actor_id' IS DISTINCT FROM grant_row.authorizer_user_id::text THEN RETURN false; END IF;
  IF incoming->>'workflow_run_id' IS NOT NULL THEN
   SELECT EXISTS(SELECT 1 FROM public.workflow_runs w
    WHERE w.id=(incoming->>'workflow_run_id')::uuid AND w.organization_id=grant_row.organization_id
    AND w.team_id=grant_row.team_id AND w.isolation_state='active' AND w.source_authority_ref=grant_row.id
    AND w.source_authority_fence=grant_row.grant_fence) INTO parent_ok;
   RETURN parent_ok;
  END IF;
  RETURN true;
 WHEN 'agent_mailbox_messages' THEN
  IF incoming->>'actor_type'='user' AND incoming->>'actor_id' IS DISTINCT FROM grant_row.authorizer_user_id::text
   THEN RETURN false; END IF;
  IF incoming->>'workflow_run_id' IS NOT NULL THEN
   SELECT EXISTS(SELECT 1 FROM public.workflow_runs w
    WHERE w.id=(incoming->>'workflow_run_id')::uuid AND w.organization_id=grant_row.organization_id
    AND w.team_id=grant_row.team_id AND w.isolation_state='active' AND w.source_authority_ref=grant_row.id
    AND w.source_authority_fence=grant_row.grant_fence) INTO parent_ok;
   RETURN parent_ok;
  END IF;
  RETURN true;
 WHEN 'comms_subscriptions' THEN
  IF grant_row.mode='configured' AND (grant_row.source_kind<>'comms_connection'
   OR incoming->>'connection_id'<>grant_row.source_ref::text) THEN RETURN false; END IF;
  SELECT EXISTS(SELECT 1 FROM public.comms_connections c WHERE c.id=(incoming->>'connection_id')::uuid
   AND c.organization_id=grant_row.organization_id AND c.team_id=grant_row.team_id AND c.isolation_state='active'
   AND c.status='active') INTO parent_ok;
  RETURN parent_ok;
 WHEN 'comms_contact_identities' THEN
  IF grant_row.mode='configured' AND grant_row.source_kind='comms_endpoint' THEN
   SELECT EXISTS(SELECT 1 FROM public.comms_endpoints e WHERE e.id=grant_row.source_ref
    AND e.organization_id=grant_row.organization_id AND e.team_id=grant_row.team_id AND e.isolation_state='active'
    AND e.status IN ('active','read_only') AND e.provider::text=incoming->>'provider'
    AND (incoming->>'provider_scope')=CASE WHEN e.provider::text='instagram' THEN e.external_account_id ELSE '' END)
    INTO parent_ok;
   RETURN parent_ok;
  END IF;
  RETURN grant_row.mode='interactive' OR grant_row.source_kind IN ('comms_connection','comms_meta_page');
 ELSE RETURN false;
 END CASE;
EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN RETURN false;
END $snapshot$;
ALTER FUNCTION security.source_snapshot_permitted(text,jsonb) OWNER TO nessie_scope_verifier;
REVOKE ALL ON FUNCTION security.source_snapshot_permitted(text,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.source_snapshot_permitted(text,jsonb) TO nessie_reference_guard_owner;
UPDATE security.protected_catalogue c
 SET definition_digest=security.function_contract_digest(p.oid),
  privilege_digest=encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex')
 FROM pg_proc p WHERE p.oid='security.source_snapshot_permitted(text,jsonb)'::regprocedure
  AND c.schema_name='security' AND c.object_name='source_snapshot_permitted'
  AND c.object_kind='function' AND c.signature=p.proargtypes::text;
SELECT security.record_table_contracts('public',ARRAY['workflow_runs']);
