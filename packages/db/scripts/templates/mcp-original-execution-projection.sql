-- A fixed original-authorized queue source projection has a dedicated owner.
-- It is never inherited by a serving login and exports neither payload nor token.
DO $owner$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='nessie_mcp_execution_projection_owner') THEN
  CREATE ROLE nessie_mcp_execution_projection_owner NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE
   NOINHERIT NOREPLICATION NOBYPASSRLS;
 END IF;
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='nessie_mcp_execution_projection_owner'
  AND (rolcanlogin OR rolsuper OR rolcreatedb OR rolcreaterole OR rolinherit OR rolreplication OR rolbypassrls))
  OR EXISTS(SELECT 1 FROM pg_auth_members WHERE roleid=(SELECT oid FROM pg_roles
   WHERE rolname='nessie_mcp_execution_projection_owner') OR member=(SELECT oid FROM pg_roles
   WHERE rolname='nessie_mcp_execution_projection_owner')) THEN
  RAISE EXCEPTION 'Original projection role must remain private and unprivileged'; END IF;
END $owner$;
GRANT USAGE ON SCHEMA public,security TO nessie_mcp_execution_projection_owner;
GRANT EXECUTE ON FUNCTION security.require_team_scope(),security.verified_scope()
 TO nessie_mcp_execution_projection_owner;
GRANT SELECT(id,organization_id,team_id,isolation_state,claim_receipt_id,claim_fence,status,locked_until,topic,
 source_authority_ref,source_authority_fence,authorizer_user_id,payload) ON public.queue_jobs
 TO nessie_mcp_execution_projection_owner;
CREATE POLICY mcp_exact_original_executable ON public.queue_jobs FOR SELECT TO nessie_mcp_execution_projection_owner
 USING(isolation_state='active' AND security.verified_scope()->>'principalKind'='user'
  AND security.verified_scope()->>'authorityKind'='job_claim'
  AND claim_receipt_id::text=security.verified_scope()->>'authorityRef'
  AND claim_fence=security.verified_scope()->>'authorityFence' AND status='processing' AND locked_until>clock_timestamp()
  AND topic='run.execute' AND organization_id::text=security.verified_scope()->>'organizationId'
  AND team_id::text=security.verified_scope()->>'teamId' AND authorizer_user_id::text=security.verified_scope()->>'principalId'
  AND source_authority_ref::text=security.verified_scope()->>'sourceAuthorityRef'
  AND source_authority_fence=security.verified_scope()->>'sourceAuthorityFence');
GRANT SELECT(id,organization_id,team_id,isolation_state,agent_id,thread_id,trigger_id,status,cancel_requested_at,
 executor_token,principal_user_id) ON public.runs TO nessie_mcp_execution_projection_owner;
-- PostgreSQL requires an UPDATE column grant/policy for FOR SHARE. This
-- immutable id cannot change, and this private NOLOGIN owner has no callable
-- mutation. Its only function is the closed original-execution projection.
GRANT UPDATE(id) ON public.runs TO nessie_mcp_execution_projection_owner;
CREATE POLICY mcp_original_execution_lock ON public.runs FOR UPDATE TO nessie_mcp_execution_projection_owner
 USING(isolation_state='active' AND organization_id::text=security.verified_scope()->>'organizationId'
  AND team_id::text=security.verified_scope()->>'teamId' AND security.verified_scope()->>'principalKind'='user'
  AND security.verified_scope()->>'authorityKind'='job_claim' AND security.private_pa_runs_visible(id))
 WITH CHECK(isolation_state='active' AND organization_id::text=security.verified_scope()->>'organizationId'
  AND team_id::text=security.verified_scope()->>'teamId' AND security.verified_scope()->>'principalKind'='user'
  AND security.verified_scope()->>'authorityKind'='job_claim' AND security.private_pa_runs_visible(id));
GRANT SELECT(id,organization_id,team_id,isolation_state,run_id,agent_id,project_id) ON public.tasks
 TO nessie_mcp_execution_projection_owner;
GRANT SELECT(id,organization_id,team_id,isolation_state,deleted_at,parent_agent_id) ON public.agents
 TO nessie_mcp_execution_projection_owner;
GRANT SELECT(id,organization_id,team_id,isolation_state,channel_id) ON public.threads TO nessie_mcp_execution_projection_owner;
GRANT SELECT(id,organization_id,team_id,isolation_state,project_id,deleted_at,archived_at) ON public.channels
 TO nessie_mcp_execution_projection_owner;
GRANT SELECT(id,organization_id,team_id,isolation_state,deleted_at) ON public.projects TO nessie_mcp_execution_projection_owner;
GRANT SELECT(id,organization_id,team_id,isolation_state,agent_id,channel_id) ON public.agent_bindings
 TO nessie_mcp_execution_projection_owner;
DO $parents$
DECLARE table_name text; helper text;
BEGIN
 FOR table_name,helper IN SELECT * FROM (VALUES('runs','runs'),('tasks','tasks'),('agents','agents'),
  ('threads','threads'),('channels','channels'),('projects','projects')) x LOOP
  EXECUTE format('GRANT EXECUTE ON FUNCTION security.%I(uuid) TO nessie_mcp_execution_projection_owner','private_pa_'||helper||'_visible');
  EXECUTE format('CREATE POLICY mcp_original_executable_parent ON public.%I FOR SELECT TO nessie_mcp_execution_projection_owner
   USING(isolation_state=''active'' AND organization_id::text=security.verified_scope()->>''organizationId''
    AND team_id::text=security.verified_scope()->>''teamId'' AND security.verified_scope()->>''principalKind''=''user''
    AND security.verified_scope()->>''authorityKind''=''job_claim'' AND security.%I(id))',table_name,'private_pa_'||helper||'_visible');
 END LOOP;
END $parents$;
CREATE POLICY mcp_original_executable_parent ON public.agent_bindings FOR SELECT TO nessie_mcp_execution_projection_owner
 USING(isolation_state='active' AND organization_id::text=security.verified_scope()->>'organizationId'
  AND team_id::text=security.verified_scope()->>'teamId' AND security.verified_scope()->>'principalKind'='user'
  AND security.verified_scope()->>'authorityKind'='job_claim'
  AND security.private_pa_agents_visible(agent_id) AND security.private_pa_channels_visible(channel_id));
