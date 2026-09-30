-- Private structural source metadata; no content or serving table projection.
CREATE FUNCTION security.configured_source_table(kind text) RETURNS text
LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog,security AS $table$
 SELECT CASE kind
  WHEN 'agent_trigger' THEN 'agent_triggers'
  WHEN 'workflow_installation' THEN 'workflow_installations'
  WHEN 'outcome_job' THEN 'outcome_jobs'
  WHEN 'task_set' THEN 'task_sets'
  WHEN 'agent_todo' THEN 'agent_todos'
  WHEN 'agent_reminder' THEN 'agent_reminders'
  WHEN 'ticket_work' THEN 'agent_ticket_work'
  WHEN 'gmail_action' THEN 'gmail_draft_actions'
  WHEN 'dashboard_source' THEN 'dashboard_data_sources'
  WHEN 'board_source' THEN 'board_sources'
  WHEN 'comms_connection' THEN 'comms_connections'
  WHEN 'comms_endpoint' THEN 'comms_endpoints'
  WHEN 'comms_meta_page' THEN 'comms_meta_page_connections'
  WHEN 'product_integration_run' THEN 'product_integration_runs'
  WHEN 'product_team_enablement' THEN 'product_team_enablements'
  WHEN 'ticket_policy' THEN 'executor_standing_policies'
  WHEN 'mailbox_send_action' THEN 'mailbox_send_actions'
  ELSE NULL END
$table$;
ALTER FUNCTION security.configured_source_table(text) OWNER TO nessie_scope_verifier;
REVOKE ALL ON FUNCTION security.configured_source_table(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.configured_source_table(text) TO nessie_auth_broker_owner;

GRANT SELECT(id,organization_id,team_id,isolation_state,source_authority_generation,source_authority_ref,source_authority_fence,enabled,status) ON public.agent_triggers TO nessie_scope_verifier;
CREATE POLICY private_source_metadata ON public.agent_triggers FOR SELECT TO nessie_scope_verifier USING(true);
GRANT SELECT(id,organization_id,team_id,isolation_state,source_authority_generation,source_authority_ref,source_authority_fence,active,status,created_by_actor_type,created_by_actor_id) ON public.workflow_installations TO nessie_scope_verifier;
CREATE POLICY private_source_metadata ON public.workflow_installations FOR SELECT TO nessie_scope_verifier USING(true);
GRANT SELECT(id,organization_id,team_id,isolation_state,source_authority_generation,source_authority_ref,source_authority_fence,status,stopped_at,completed_at,requester_user_id) ON public.outcome_jobs TO nessie_scope_verifier;
CREATE POLICY private_source_metadata ON public.outcome_jobs FOR SELECT TO nessie_scope_verifier USING(true);
GRANT SELECT(id,organization_id,team_id,isolation_state,source_authority_generation,source_authority_ref,source_authority_fence,status,owner_user_id) ON public.task_sets TO nessie_scope_verifier;
CREATE POLICY private_source_metadata ON public.task_sets FOR SELECT TO nessie_scope_verifier USING(true);
GRANT SELECT(id,organization_id,team_id,isolation_state,source_authority_generation,source_authority_ref,source_authority_fence,status,created_by_user_id) ON public.agent_todos TO nessie_scope_verifier;
CREATE POLICY private_source_metadata ON public.agent_todos FOR SELECT TO nessie_scope_verifier USING(true);
GRANT SELECT(id,organization_id,team_id,isolation_state,source_authority_generation,source_authority_ref,source_authority_fence,status,created_by_run_id) ON public.agent_reminders TO nessie_scope_verifier;
CREATE POLICY private_source_metadata ON public.agent_reminders FOR SELECT TO nessie_scope_verifier USING(true);
GRANT SELECT(id,organization_id,team_id,isolation_state,source_authority_generation,source_authority_ref,source_authority_fence,status,ended_at,started_by_user_id) ON public.agent_ticket_work TO nessie_scope_verifier;
CREATE POLICY private_source_metadata ON public.agent_ticket_work FOR SELECT TO nessie_scope_verifier USING(true);
GRANT SELECT(id,organization_id,team_id,isolation_state,source_authority_generation,source_authority_ref,source_authority_fence,state,owner_user_id) ON public.gmail_draft_actions TO nessie_scope_verifier;
CREATE POLICY private_source_metadata ON public.gmail_draft_actions FOR SELECT TO nessie_scope_verifier USING(true);
GRANT SELECT(id,organization_id,team_id,isolation_state,source_authority_generation,source_authority_ref,source_authority_fence,archived_at,authority_user_id) ON public.dashboard_data_sources TO nessie_scope_verifier;
CREATE POLICY private_source_metadata ON public.dashboard_data_sources FOR SELECT TO nessie_scope_verifier USING(true);
GRANT SELECT(id,organization_id,team_id,isolation_state,source_authority_generation,source_authority_ref,source_authority_fence,connection_id,created_by_user_id) ON public.board_sources TO nessie_scope_verifier;
CREATE POLICY private_source_metadata ON public.board_sources FOR SELECT TO nessie_scope_verifier USING(true);
GRANT SELECT(id,organization_id,team_id,isolation_state,source_authority_generation,source_authority_ref,source_authority_fence,status,owner_user_id) ON public.comms_connections TO nessie_scope_verifier;
CREATE POLICY private_source_metadata ON public.comms_connections FOR SELECT TO nessie_scope_verifier USING(true);
GRANT SELECT(id,organization_id,team_id,isolation_state,source_authority_generation,source_authority_ref,source_authority_fence,status,monitor_user_id,sender_activated_by_user_id) ON public.comms_endpoints TO nessie_scope_verifier;
CREATE POLICY private_source_metadata ON public.comms_endpoints FOR SELECT TO nessie_scope_verifier USING(true);
GRANT SELECT(id,organization_id,team_id,isolation_state,source_authority_generation,source_authority_ref,source_authority_fence,status,connected_by_user_id) ON public.comms_meta_page_connections TO nessie_scope_verifier;
CREATE POLICY private_source_metadata ON public.comms_meta_page_connections FOR SELECT TO nessie_scope_verifier USING(true);
GRANT SELECT(id,organization_id,team_id,isolation_state,source_authority_generation,source_authority_ref,source_authority_fence,status,requested_by_user_id,principal_user_id) ON public.product_integration_runs TO nessie_scope_verifier;
CREATE POLICY private_source_metadata ON public.product_integration_runs FOR SELECT TO nessie_scope_verifier USING(true);
GRANT SELECT(id,organization_id,team_id,isolation_state,source_authority_generation,source_authority_ref,source_authority_fence,enabled,configured_by_user_id) ON public.product_team_enablements TO nessie_scope_verifier;
CREATE POLICY private_source_metadata ON public.product_team_enablements FOR SELECT TO nessie_scope_verifier USING(true);
GRANT SELECT(id,organization_id,team_id,isolation_state,source_authority_generation,source_authority_ref,source_authority_fence,status,confirmed_at,ended_at,author_user_id) ON public.executor_standing_policies TO nessie_scope_verifier;
CREATE POLICY private_source_metadata ON public.executor_standing_policies FOR SELECT TO nessie_scope_verifier USING(true);
GRANT SELECT(id,organization_id,team_id,isolation_state,source_authority_generation,source_authority_ref,source_authority_fence,state,owner_user_id) ON public.mailbox_send_actions TO nessie_scope_verifier;
CREATE POLICY private_source_metadata ON public.mailbox_send_actions FOR SELECT TO nessie_scope_verifier USING(true);
GRANT SELECT(id,organization_id,team_id,isolation_state,status) ON public.board_source_connections TO nessie_scope_verifier;
CREATE POLICY private_source_metadata ON public.board_source_connections FOR SELECT TO nessie_scope_verifier USING(true);

CREATE FUNCTION security.configured_source_metadata(kind text,source_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $metadata$
DECLARE result jsonb;
BEGIN
 CASE kind
 WHEN 'agent_trigger' THEN
  SELECT jsonb_build_object('kind',configured_source_metadata.kind,'id',s.id,'organizationId',s.organization_id,'teamId',s.team_id,
   'generation',s.source_authority_generation::text,'sourceAuthorityRef',s.source_authority_ref,
   'sourceAuthorityFence',s.source_authority_fence,'authorizerUserId',NULL::uuid,
   'active',s.isolation_state='active' AND s.organization_id IS NOT NULL AND s.team_id IS NOT NULL AND (s.enabled AND s.status::text='active'))
  INTO result FROM public.agent_triggers s WHERE s.id=source_id;
 WHEN 'workflow_installation' THEN
  SELECT jsonb_build_object('kind',configured_source_metadata.kind,'id',s.id,'organizationId',s.organization_id,'teamId',s.team_id,
   'generation',s.source_authority_generation::text,'sourceAuthorityRef',s.source_authority_ref,
   'sourceAuthorityFence',s.source_authority_fence,'authorizerUserId',CASE WHEN s.created_by_actor_type='user' THEN s.created_by_actor_id::uuid ELSE NULL END,
   'active',s.isolation_state='active' AND s.organization_id IS NOT NULL AND s.team_id IS NOT NULL AND (s.active AND s.status::text='active'))
  INTO result FROM public.workflow_installations s WHERE s.id=source_id;
 WHEN 'outcome_job' THEN
  SELECT jsonb_build_object('kind',configured_source_metadata.kind,'id',s.id,'organizationId',s.organization_id,'teamId',s.team_id,
   'generation',s.source_authority_generation::text,'sourceAuthorityRef',s.source_authority_ref,
   'sourceAuthorityFence',s.source_authority_fence,'authorizerUserId',s.requester_user_id,
   'active',s.isolation_state='active' AND s.organization_id IS NOT NULL AND s.team_id IS NOT NULL AND (s.status::text IN ('planning','awaiting_setup','working','needs_access') AND s.stopped_at IS NULL AND s.completed_at IS NULL))
  INTO result FROM public.outcome_jobs s WHERE s.id=source_id;
 WHEN 'task_set' THEN
  SELECT jsonb_build_object('kind',configured_source_metadata.kind,'id',s.id,'organizationId',s.organization_id,'teamId',s.team_id,
   'generation',s.source_authority_generation::text,'sourceAuthorityRef',s.source_authority_ref,
   'sourceAuthorityFence',s.source_authority_fence,'authorizerUserId',s.owner_user_id,
   'active',s.isolation_state='active' AND s.organization_id IS NOT NULL AND s.team_id IS NOT NULL AND (s.status IN ('importing','ready','running','waiting')))
  INTO result FROM public.task_sets s WHERE s.id=source_id;
 WHEN 'agent_todo' THEN
  SELECT jsonb_build_object('kind',configured_source_metadata.kind,'id',s.id,'organizationId',s.organization_id,'teamId',s.team_id,
   'generation',s.source_authority_generation::text,'sourceAuthorityRef',s.source_authority_ref,
   'sourceAuthorityFence',s.source_authority_fence,'authorizerUserId',s.created_by_user_id,
   'active',s.isolation_state='active' AND s.organization_id IS NOT NULL AND s.team_id IS NOT NULL AND (s.status::text IN ('open','running')))
  INTO result FROM public.agent_todos s WHERE s.id=source_id;
 WHEN 'agent_reminder' THEN
  SELECT jsonb_build_object('kind',configured_source_metadata.kind,'id',s.id,'organizationId',s.organization_id,'teamId',s.team_id,
   'generation',s.source_authority_generation::text,'sourceAuthorityRef',s.source_authority_ref,
   'sourceAuthorityFence',s.source_authority_fence,'authorizerUserId',NULL::uuid,
   'active',s.isolation_state='active' AND s.organization_id IS NOT NULL AND s.team_id IS NOT NULL AND (s.status='pending'))
  INTO result FROM public.agent_reminders s WHERE s.id=source_id;
 WHEN 'ticket_work' THEN
  SELECT jsonb_build_object('kind',configured_source_metadata.kind,'id',s.id,'organizationId',s.organization_id,'teamId',s.team_id,
   'generation',s.source_authority_generation::text,'sourceAuthorityRef',s.source_authority_ref,
   'sourceAuthorityFence',s.source_authority_fence,'authorizerUserId',s.started_by_user_id,
   'active',s.isolation_state='active' AND s.organization_id IS NOT NULL AND s.team_id IS NOT NULL AND (s.status IN ('queued','active','parked','waiting_machine') AND s.ended_at IS NULL))
  INTO result FROM public.agent_ticket_work s WHERE s.id=source_id;
 WHEN 'gmail_action' THEN
  SELECT jsonb_build_object('kind',configured_source_metadata.kind,'id',s.id,'organizationId',s.organization_id,'teamId',s.team_id,
   'generation',s.source_authority_generation::text,'sourceAuthorityRef',s.source_authority_ref,
   'sourceAuthorityFence',s.source_authority_fence,'authorizerUserId',s.owner_user_id,
   'active',s.isolation_state='active' AND s.organization_id IS NOT NULL AND s.team_id IS NOT NULL AND (s.state::text IN ('creating','draft','updating','update_unknown','sending','dispatching','delivery_unknown')))
  INTO result FROM public.gmail_draft_actions s WHERE s.id=source_id;
 WHEN 'dashboard_source' THEN
  SELECT jsonb_build_object('kind',configured_source_metadata.kind,'id',s.id,'organizationId',s.organization_id,'teamId',s.team_id,
   'generation',s.source_authority_generation::text,'sourceAuthorityRef',s.source_authority_ref,
   'sourceAuthorityFence',s.source_authority_fence,'authorizerUserId',s.authority_user_id,
   'active',s.isolation_state='active' AND s.organization_id IS NOT NULL AND s.team_id IS NOT NULL AND (s.archived_at IS NULL))
  INTO result FROM public.dashboard_data_sources s WHERE s.id=source_id;
 WHEN 'board_source' THEN
  SELECT jsonb_build_object('kind',configured_source_metadata.kind,'id',s.id,'organizationId',s.organization_id,'teamId',s.team_id,
   'generation',s.source_authority_generation::text,'sourceAuthorityRef',s.source_authority_ref,
   'sourceAuthorityFence',s.source_authority_fence,'authorizerUserId',s.created_by_user_id,
   'active',s.isolation_state='active' AND s.organization_id IS NOT NULL AND s.team_id IS NOT NULL AND (EXISTS(SELECT 1 FROM public.board_source_connections c WHERE c.id=s.connection_id AND c.organization_id=s.organization_id AND c.team_id=s.team_id AND c.isolation_state='active' AND c.status::text='active')))
  INTO result FROM public.board_sources s WHERE s.id=source_id;
 WHEN 'comms_connection' THEN
  SELECT jsonb_build_object('kind',configured_source_metadata.kind,'id',s.id,'organizationId',s.organization_id,'teamId',s.team_id,
   'generation',s.source_authority_generation::text,'sourceAuthorityRef',s.source_authority_ref,
   'sourceAuthorityFence',s.source_authority_fence,'authorizerUserId',s.owner_user_id,
   'active',s.isolation_state='active' AND s.organization_id IS NOT NULL AND s.team_id IS NOT NULL AND (s.status::text='active'))
  INTO result FROM public.comms_connections s WHERE s.id=source_id;
 WHEN 'comms_endpoint' THEN
  SELECT jsonb_build_object('kind',configured_source_metadata.kind,'id',s.id,'organizationId',s.organization_id,'teamId',s.team_id,
   'generation',s.source_authority_generation::text,'sourceAuthorityRef',s.source_authority_ref,
   'sourceAuthorityFence',s.source_authority_fence,'authorizerUserId',COALESCE(s.monitor_user_id,s.sender_activated_by_user_id),
   'active',s.isolation_state='active' AND s.organization_id IS NOT NULL AND s.team_id IS NOT NULL AND (s.status::text IN ('active','read_only')))
  INTO result FROM public.comms_endpoints s WHERE s.id=source_id;
 WHEN 'comms_meta_page' THEN
  SELECT jsonb_build_object('kind',configured_source_metadata.kind,'id',s.id,'organizationId',s.organization_id,'teamId',s.team_id,
   'generation',s.source_authority_generation::text,'sourceAuthorityRef',s.source_authority_ref,
   'sourceAuthorityFence',s.source_authority_fence,'authorizerUserId',s.connected_by_user_id,
   'active',s.isolation_state='active' AND s.organization_id IS NOT NULL AND s.team_id IS NOT NULL AND (s.status::text='active'))
  INTO result FROM public.comms_meta_page_connections s WHERE s.id=source_id;
 WHEN 'product_integration_run' THEN
  SELECT jsonb_build_object('kind',configured_source_metadata.kind,'id',s.id,'organizationId',s.organization_id,'teamId',s.team_id,
   'generation',s.source_authority_generation::text,'sourceAuthorityRef',s.source_authority_ref,
   'sourceAuthorityFence',s.source_authority_fence,'authorizerUserId',COALESCE(s.principal_user_id,s.requested_by_user_id),
   'active',s.isolation_state='active' AND s.organization_id IS NOT NULL AND s.team_id IS NOT NULL AND (s.status::text IN ('queued','running','drafting','needs_setup')))
  INTO result FROM public.product_integration_runs s WHERE s.id=source_id;
 WHEN 'product_team_enablement' THEN
  SELECT jsonb_build_object('kind',configured_source_metadata.kind,'id',s.id,'organizationId',s.organization_id,'teamId',s.team_id,
   'generation',s.source_authority_generation::text,'sourceAuthorityRef',s.source_authority_ref,
   'sourceAuthorityFence',s.source_authority_fence,'authorizerUserId',s.configured_by_user_id,
   'active',s.isolation_state='active' AND s.organization_id IS NOT NULL AND s.team_id IS NOT NULL AND (s.enabled))
  INTO result FROM public.product_team_enablements s WHERE s.id=source_id;
 WHEN 'ticket_policy' THEN
  SELECT jsonb_build_object('kind',configured_source_metadata.kind,'id',s.id,'organizationId',s.organization_id,'teamId',s.team_id,
   'generation',s.source_authority_generation::text,'sourceAuthorityRef',s.source_authority_ref,
   'sourceAuthorityFence',s.source_authority_fence,'authorizerUserId',s.author_user_id,
   'active',s.isolation_state='active' AND s.organization_id IS NOT NULL AND s.team_id IS NOT NULL AND (s.status='live' AND s.confirmed_at IS NOT NULL AND s.ended_at IS NULL))
  INTO result FROM public.executor_standing_policies s WHERE s.id=source_id;
 WHEN 'mailbox_send_action' THEN
  SELECT jsonb_build_object('kind',configured_source_metadata.kind,'id',s.id,'organizationId',s.organization_id,'teamId',s.team_id,
   'generation',s.source_authority_generation::text,'sourceAuthorityRef',s.source_authority_ref,
   'sourceAuthorityFence',s.source_authority_fence,'authorizerUserId',s.owner_user_id,
   'active',s.isolation_state='active' AND s.organization_id IS NOT NULL AND s.team_id IS NOT NULL AND (s.state::text IN ('ready','dispatching','delivery_unknown')))
  INTO result FROM public.mailbox_send_actions s WHERE s.id=source_id;
 ELSE RETURN NULL;
 END CASE;
 RETURN result;
EXCEPTION WHEN data_exception OR invalid_text_representation THEN RETURN NULL;
END $metadata$;
ALTER FUNCTION security.configured_source_metadata(text,uuid) OWNER TO nessie_scope_verifier;
REVOKE ALL ON FUNCTION security.configured_source_metadata(text,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.configured_source_metadata(text,uuid)
 TO nessie_auth_broker_owner,nessie_dispatch_broker_owner;

INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,signature,definition_digest,privilege_digest)
SELECT 'security',p.proname,'function',p.proargtypes::text,security.function_contract_digest(p.oid),
 encode(public.digest(COALESCE(p.proacl::text,'') || ':' || p.proowner::text,'sha256'),'hex')
FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security'
 AND p.proname IN ('configured_source_table','configured_source_metadata');
SELECT security.record_table_contracts('public',ARRAY['agent_triggers','workflow_installations','outcome_jobs','task_sets','agent_todos','agent_reminders','agent_ticket_work','gmail_draft_actions','dashboard_data_sources','board_sources','comms_connections','comms_endpoints','comms_meta_page_connections','product_integration_runs','product_team_enablements','executor_standing_policies','mailbox_send_actions','board_source_connections']);
