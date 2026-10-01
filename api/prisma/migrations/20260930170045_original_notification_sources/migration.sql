-- AUTH221: one original recipient effect, serialized against both sources.
DO $owner$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='nessie_notification_commit_owner') THEN
  CREATE ROLE nessie_notification_commit_owner NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE
   NOREPLICATION NOBYPASSRLS NOINHERIT;
 END IF;
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='nessie_notification_commit_owner'
  AND (rolcanlogin OR rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls OR rolinherit))
  OR EXISTS(SELECT 1 FROM pg_auth_members WHERE roleid=(SELECT oid FROM pg_roles
   WHERE rolname='nessie_notification_commit_owner') OR member=(SELECT oid FROM pg_roles
   WHERE rolname='nessie_notification_commit_owner')) THEN
  RAISE EXCEPTION 'Original notification metadata owner is unsafe' USING ERRCODE='42501'; END IF;
END $owner$;
GRANT USAGE ON SCHEMA public,security TO nessie_notification_commit_owner;
GRANT EXECUTE ON FUNCTION security.require_team_scope(),security.verified_scope(),security.verified_team_frame(),
 security.auth_family_request_active(jsonb),security.auth_recipient_session_binding(uuid,bigint,uuid,uuid,uuid),
 security.source_authority_active(uuid,text,uuid,uuid,text,text,text),security.configured_source_table(text),
 security.configured_source_metadata(text,uuid) TO nessie_notification_commit_owner;

CREATE TABLE security.notification_producer_commits (
 receipt_id uuid PRIMARY KEY REFERENCES security.uoa_family_use_receipts(id) ON DELETE CASCADE,receipt_fence text NOT NULL,
 backend_pid integer NOT NULL,full_xid text NOT NULL,organization_id uuid NOT NULL,team_id uuid NOT NULL,
 user_id uuid NOT NULL,session_id uuid NOT NULL,scope_generation bigint NOT NULL,
 expires_at timestamptz NOT NULL,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK(receipt_fence~'^[0-9a-f]{64}$'),CHECK(scope_generation>=0)
);
ALTER TABLE security.notification_producer_commits OWNER TO nessie_data_owner;
ALTER TABLE security.notification_producer_commits ENABLE ROW LEVEL SECURITY;
ALTER TABLE security.notification_producer_commits FORCE ROW LEVEL SECURITY;
REVOKE ALL ON security.notification_producer_commits FROM PUBLIC;
GRANT SELECT,INSERT ON security.notification_producer_commits TO nessie_notification_commit_owner;
CREATE POLICY original_effect_metadata ON security.notification_producer_commits TO nessie_notification_commit_owner
 USING(true) WITH CHECK(true);
INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,model_class)
 VALUES('security','notification_producer_commits','table','PRIVATE_AUTHORITY');

GRANT SELECT(expires_at,id,isolation_state,organization_id,revoked_at,team_id,token_version,user_id),UPDATE(id) ON public.agent_access_credentials TO nessie_notification_commit_owner;
CREATE POLICY notification_source_metadata ON public.agent_access_credentials FOR SELECT TO nessie_notification_commit_owner USING(true);
CREATE POLICY notification_source_lock ON public.agent_access_credentials FOR UPDATE TO nessie_notification_commit_owner USING(true) WITH CHECK(false);
GRANT SELECT(id),UPDATE(id) ON public.agent_delegations TO nessie_notification_commit_owner;
CREATE POLICY notification_source_metadata ON public.agent_delegations FOR SELECT TO nessie_notification_commit_owner USING(true);
CREATE POLICY notification_source_lock ON public.agent_delegations FOR UPDATE TO nessie_notification_commit_owner USING(true) WITH CHECK(false);
GRANT SELECT(id),UPDATE(id) ON public.agent_mailbox_messages TO nessie_notification_commit_owner;
CREATE POLICY notification_source_metadata ON public.agent_mailbox_messages FOR SELECT TO nessie_notification_commit_owner USING(true);
CREATE POLICY notification_source_lock ON public.agent_mailbox_messages FOR UPDATE TO nessie_notification_commit_owner USING(true) WITH CHECK(false);
GRANT SELECT(id,isolation_state,organization_id,source_authority_fence,source_authority_generation,source_authority_ref,team_id),UPDATE(id) ON public.agent_reminders TO nessie_notification_commit_owner;
CREATE POLICY notification_source_metadata ON public.agent_reminders FOR SELECT TO nessie_notification_commit_owner USING(true);
CREATE POLICY notification_source_lock ON public.agent_reminders FOR UPDATE TO nessie_notification_commit_owner USING(true) WITH CHECK(false);
GRANT SELECT(id,isolation_state,organization_id,source_authority_fence,source_authority_generation,source_authority_ref,team_id),UPDATE(id) ON public.agent_ticket_work TO nessie_notification_commit_owner;
CREATE POLICY notification_source_metadata ON public.agent_ticket_work FOR SELECT TO nessie_notification_commit_owner USING(true);
CREATE POLICY notification_source_lock ON public.agent_ticket_work FOR UPDATE TO nessie_notification_commit_owner USING(true) WITH CHECK(false);
GRANT SELECT(id,isolation_state,organization_id,source_authority_fence,source_authority_generation,source_authority_ref,team_id),UPDATE(id) ON public.agent_todos TO nessie_notification_commit_owner;
CREATE POLICY notification_source_metadata ON public.agent_todos FOR SELECT TO nessie_notification_commit_owner USING(true);
CREATE POLICY notification_source_lock ON public.agent_todos FOR UPDATE TO nessie_notification_commit_owner USING(true) WITH CHECK(false);
GRANT SELECT(id),UPDATE(id) ON public.agent_trigger_deliveries TO nessie_notification_commit_owner;
CREATE POLICY notification_source_metadata ON public.agent_trigger_deliveries FOR SELECT TO nessie_notification_commit_owner USING(true);
CREATE POLICY notification_source_lock ON public.agent_trigger_deliveries FOR UPDATE TO nessie_notification_commit_owner USING(true) WITH CHECK(false);
GRANT SELECT(id,isolation_state,organization_id,source_authority_fence,source_authority_generation,source_authority_ref,team_id),UPDATE(id) ON public.agent_triggers TO nessie_notification_commit_owner;
CREATE POLICY notification_source_metadata ON public.agent_triggers FOR SELECT TO nessie_notification_commit_owner USING(true);
CREATE POLICY notification_source_lock ON public.agent_triggers FOR UPDATE TO nessie_notification_commit_owner USING(true) WITH CHECK(false);
GRANT SELECT(id,revoked_at,scope_generation,selected_organization_id,selected_team_id,user_id),UPDATE(id) ON public.auth_sessions TO nessie_notification_commit_owner;
CREATE POLICY notification_source_metadata ON public.auth_sessions FOR SELECT TO nessie_notification_commit_owner USING(true);
CREATE POLICY notification_source_lock ON public.auth_sessions FOR UPDATE TO nessie_notification_commit_owner USING(true) WITH CHECK(false);
GRANT SELECT(id,isolation_state,organization_id,team_id),UPDATE(id) ON public.board_source_connections TO nessie_notification_commit_owner;
CREATE POLICY notification_source_metadata ON public.board_source_connections FOR SELECT TO nessie_notification_commit_owner USING(true);
CREATE POLICY notification_source_lock ON public.board_source_connections FOR UPDATE TO nessie_notification_commit_owner USING(true) WITH CHECK(false);
GRANT SELECT(connection_id,id,isolation_state,organization_id,source_authority_fence,source_authority_generation,source_authority_ref,team_id),UPDATE(id) ON public.board_sources TO nessie_notification_commit_owner;
CREATE POLICY notification_source_metadata ON public.board_sources FOR SELECT TO nessie_notification_commit_owner USING(true);
CREATE POLICY notification_source_lock ON public.board_sources FOR UPDATE TO nessie_notification_commit_owner USING(true) WITH CHECK(false);
GRANT SELECT(id,isolation_state,organization_id,source_authority_fence,source_authority_generation,source_authority_ref,team_id),UPDATE(id) ON public.comms_connections TO nessie_notification_commit_owner;
CREATE POLICY notification_source_metadata ON public.comms_connections FOR SELECT TO nessie_notification_commit_owner USING(true);
CREATE POLICY notification_source_lock ON public.comms_connections FOR UPDATE TO nessie_notification_commit_owner USING(true) WITH CHECK(false);
GRANT SELECT(id),UPDATE(id) ON public.comms_contact_identities TO nessie_notification_commit_owner;
CREATE POLICY notification_source_metadata ON public.comms_contact_identities FOR SELECT TO nessie_notification_commit_owner USING(true);
CREATE POLICY notification_source_lock ON public.comms_contact_identities FOR UPDATE TO nessie_notification_commit_owner USING(true) WITH CHECK(false);
GRANT SELECT(id,isolation_state,organization_id,source_authority_fence,source_authority_generation,source_authority_ref,team_id),UPDATE(id) ON public.comms_endpoints TO nessie_notification_commit_owner;
CREATE POLICY notification_source_metadata ON public.comms_endpoints FOR SELECT TO nessie_notification_commit_owner USING(true);
CREATE POLICY notification_source_lock ON public.comms_endpoints FOR UPDATE TO nessie_notification_commit_owner USING(true) WITH CHECK(false);
GRANT SELECT(id,isolation_state,organization_id,source_authority_fence,source_authority_generation,source_authority_ref,team_id),UPDATE(id) ON public.comms_meta_page_connections TO nessie_notification_commit_owner;
CREATE POLICY notification_source_metadata ON public.comms_meta_page_connections FOR SELECT TO nessie_notification_commit_owner USING(true);
CREATE POLICY notification_source_lock ON public.comms_meta_page_connections FOR UPDATE TO nessie_notification_commit_owner USING(true) WITH CHECK(false);
GRANT SELECT(id),UPDATE(id) ON public.comms_subscriptions TO nessie_notification_commit_owner;
CREATE POLICY notification_source_metadata ON public.comms_subscriptions FOR SELECT TO nessie_notification_commit_owner USING(true);
CREATE POLICY notification_source_lock ON public.comms_subscriptions FOR UPDATE TO nessie_notification_commit_owner USING(true) WITH CHECK(false);
GRANT SELECT(id,isolation_state,organization_id,source_authority_fence,source_authority_generation,source_authority_ref,team_id),UPDATE(id) ON public.dashboard_data_sources TO nessie_notification_commit_owner;
CREATE POLICY notification_source_metadata ON public.dashboard_data_sources FOR SELECT TO nessie_notification_commit_owner USING(true);
CREATE POLICY notification_source_lock ON public.dashboard_data_sources FOR UPDATE TO nessie_notification_commit_owner USING(true) WITH CHECK(false);
GRANT SELECT(id,inactive_at,organization_id,user_id),UPDATE(id) ON public.device_tokens TO nessie_notification_commit_owner;
CREATE POLICY notification_source_metadata ON public.device_tokens FOR SELECT TO nessie_notification_commit_owner USING(true);
CREATE POLICY notification_source_lock ON public.device_tokens FOR UPDATE TO nessie_notification_commit_owner USING(true) WITH CHECK(false);
GRANT SELECT(id,isolation_state,organization_id,source_authority_fence,source_authority_generation,source_authority_ref,team_id),UPDATE(id) ON public.executor_standing_policies TO nessie_notification_commit_owner;
CREATE POLICY notification_source_metadata ON public.executor_standing_policies FOR SELECT TO nessie_notification_commit_owner USING(true);
CREATE POLICY notification_source_lock ON public.executor_standing_policies FOR UPDATE TO nessie_notification_commit_owner USING(true) WITH CHECK(false);
GRANT SELECT(id,isolation_state,organization_id,source_authority_fence,source_authority_generation,source_authority_ref,team_id),UPDATE(id) ON public.gmail_draft_actions TO nessie_notification_commit_owner;
CREATE POLICY notification_source_metadata ON public.gmail_draft_actions FOR SELECT TO nessie_notification_commit_owner USING(true);
CREATE POLICY notification_source_lock ON public.gmail_draft_actions FOR UPDATE TO nessie_notification_commit_owner USING(true) WITH CHECK(false);
GRANT SELECT(id,isolation_state,organization_id,source_authority_fence,source_authority_generation,source_authority_ref,team_id),UPDATE(id) ON public.mailbox_send_actions TO nessie_notification_commit_owner;
CREATE POLICY notification_source_metadata ON public.mailbox_send_actions FOR SELECT TO nessie_notification_commit_owner USING(true);
CREATE POLICY notification_source_lock ON public.mailbox_send_actions FOR UPDATE TO nessie_notification_commit_owner USING(true) WITH CHECK(false);
GRANT SELECT(external_org_id,id),UPDATE(id) ON public.organizations TO nessie_notification_commit_owner;
CREATE POLICY notification_source_metadata ON public.organizations FOR SELECT TO nessie_notification_commit_owner USING(true);
CREATE POLICY notification_source_lock ON public.organizations FOR UPDATE TO nessie_notification_commit_owner USING(true) WITH CHECK(false);
GRANT SELECT(id,isolation_state,organization_id,source_authority_fence,source_authority_generation,source_authority_ref,team_id),UPDATE(id) ON public.outcome_jobs TO nessie_notification_commit_owner;
CREATE POLICY notification_source_metadata ON public.outcome_jobs FOR SELECT TO nessie_notification_commit_owner USING(true);
CREATE POLICY notification_source_lock ON public.outcome_jobs FOR UPDATE TO nessie_notification_commit_owner USING(true) WITH CHECK(false);
GRANT SELECT(id,isolation_state,organization_id,source_authority_fence,source_authority_generation,source_authority_ref,team_id),UPDATE(id) ON public.product_integration_runs TO nessie_notification_commit_owner;
CREATE POLICY notification_source_metadata ON public.product_integration_runs FOR SELECT TO nessie_notification_commit_owner USING(true);
CREATE POLICY notification_source_lock ON public.product_integration_runs FOR UPDATE TO nessie_notification_commit_owner USING(true) WITH CHECK(false);
GRANT SELECT(id,isolation_state,organization_id,source_authority_fence,source_authority_generation,source_authority_ref,team_id),UPDATE(id) ON public.product_team_enablements TO nessie_notification_commit_owner;
CREATE POLICY notification_source_metadata ON public.product_team_enablements FOR SELECT TO nessie_notification_commit_owner USING(true);
CREATE POLICY notification_source_lock ON public.product_team_enablements FOR UPDATE TO nessie_notification_commit_owner USING(true) WITH CHECK(false);
GRANT SELECT(attempt,authorizer_user_id,claim_fence,claim_receipt_id,data_kind,id,isolation_state,locked_until,organization_id,payload,source_authority_fence,source_authority_kind,source_authority_ref,status,team_id,topic),UPDATE(id) ON public.queue_jobs TO nessie_notification_commit_owner;
CREATE POLICY notification_source_metadata ON public.queue_jobs FOR SELECT TO nessie_notification_commit_owner USING(true);
CREATE POLICY notification_source_lock ON public.queue_jobs FOR UPDATE TO nessie_notification_commit_owner USING(true) WITH CHECK(false);
GRANT SELECT(expires_at,family_id,id,revoked_at,session_id,user_id),UPDATE(id) ON public.refresh_tokens TO nessie_notification_commit_owner;
CREATE POLICY notification_source_metadata ON public.refresh_tokens FOR SELECT TO nessie_notification_commit_owner USING(true);
CREATE POLICY notification_source_lock ON public.refresh_tokens FOR UPDATE TO nessie_notification_commit_owner USING(true) WITH CHECK(false);
GRANT SELECT(seq),UPDATE(seq) ON public.run_thread_pending_messages TO nessie_notification_commit_owner;
CREATE POLICY notification_source_metadata ON public.run_thread_pending_messages FOR SELECT TO nessie_notification_commit_owner USING(true);
CREATE POLICY notification_source_lock ON public.run_thread_pending_messages FOR UPDATE TO nessie_notification_commit_owner USING(true) WITH CHECK(false);
GRANT SELECT(id,isolation_state,organization_id,source_authority_fence,source_authority_generation,source_authority_ref,team_id),UPDATE(id) ON public.task_sets TO nessie_notification_commit_owner;
CREATE POLICY notification_source_metadata ON public.task_sets FOR SELECT TO nessie_notification_commit_owner USING(true);
CREATE POLICY notification_source_lock ON public.task_sets FOR UPDATE TO nessie_notification_commit_owner USING(true) WITH CHECK(false);
GRANT SELECT(external_org_id,external_team_id,id,organization_id,system_managed),UPDATE(id) ON public.teams TO nessie_notification_commit_owner;
CREATE POLICY notification_source_metadata ON public.teams FOR SELECT TO nessie_notification_commit_owner USING(true);
CREATE POLICY notification_source_lock ON public.teams FOR UPDATE TO nessie_notification_commit_owner USING(true) WITH CHECK(false);
GRANT SELECT(family_id,generation,last_local_token_id,organization_id,refresh_token_expires_at,subject,team_id,token_version,user_id),UPDATE(family_id) ON public.uoa_session_credentials TO nessie_notification_commit_owner;
CREATE POLICY notification_source_metadata ON public.uoa_session_credentials FOR SELECT TO nessie_notification_commit_owner USING(true);
CREATE POLICY notification_source_lock ON public.uoa_session_credentials FOR UPDATE TO nessie_notification_commit_owner USING(true) WITH CHECK(false);
GRANT SELECT(id,isolation_state,organization_id,read_at,team_id,user_id),UPDATE(id) ON public.user_alerts TO nessie_notification_commit_owner;
CREATE POLICY notification_source_metadata ON public.user_alerts FOR SELECT TO nessie_notification_commit_owner USING(true);
CREATE POLICY notification_source_lock ON public.user_alerts FOR UPDATE TO nessie_notification_commit_owner USING(true) WITH CHECK(false);
GRANT SELECT(id,token_version,uoa_sub),UPDATE(id) ON public.users TO nessie_notification_commit_owner;
CREATE POLICY notification_source_metadata ON public.users FOR SELECT TO nessie_notification_commit_owner USING(true);
CREATE POLICY notification_source_lock ON public.users FOR UPDATE TO nessie_notification_commit_owner USING(true) WITH CHECK(false);
GRANT SELECT(expires_at,id,installation_id,isolation_state,organization_id,revoked_at,session_id,team_id,token_version,user_id),UPDATE(id) ON public.voice_device_credentials TO nessie_notification_commit_owner;
CREATE POLICY notification_source_metadata ON public.voice_device_credentials FOR SELECT TO nessie_notification_commit_owner USING(true);
CREATE POLICY notification_source_lock ON public.voice_device_credentials FOR UPDATE TO nessie_notification_commit_owner USING(true) WITH CHECK(false);
GRANT SELECT(id,organization_id,revoked_at,user_id),UPDATE(id) ON public.voice_installations TO nessie_notification_commit_owner;
CREATE POLICY notification_source_metadata ON public.voice_installations FOR SELECT TO nessie_notification_commit_owner USING(true);
CREATE POLICY notification_source_lock ON public.voice_installations FOR UPDATE TO nessie_notification_commit_owner USING(true) WITH CHECK(false);
GRANT SELECT(id,organization_id,user_id),UPDATE(id) ON public.web_push_subscriptions TO nessie_notification_commit_owner;
CREATE POLICY notification_source_metadata ON public.web_push_subscriptions FOR SELECT TO nessie_notification_commit_owner USING(true);
CREATE POLICY notification_source_lock ON public.web_push_subscriptions FOR UPDATE TO nessie_notification_commit_owner USING(true) WITH CHECK(false);
GRANT SELECT(id,isolation_state,organization_id,source_authority_fence,source_authority_generation,source_authority_ref,team_id),UPDATE(id) ON public.workflow_installations TO nessie_notification_commit_owner;
CREATE POLICY notification_source_metadata ON public.workflow_installations FOR SELECT TO nessie_notification_commit_owner USING(true);
CREATE POLICY notification_source_lock ON public.workflow_installations FOR UPDATE TO nessie_notification_commit_owner USING(true) WITH CHECK(false);
GRANT SELECT,UPDATE(id) ON security.uoa_family_use_receipts TO nessie_notification_commit_owner;
CREATE POLICY notification_source_metadata ON security.uoa_family_use_receipts FOR SELECT TO nessie_notification_commit_owner USING(true);
CREATE POLICY notification_source_lock ON security.uoa_family_use_receipts FOR UPDATE TO nessie_notification_commit_owner USING(true) WITH CHECK(false);
GRANT SELECT,UPDATE(endpoint_id) ON security.push_registration_bindings TO nessie_notification_commit_owner;
CREATE POLICY notification_source_metadata ON security.push_registration_bindings FOR SELECT TO nessie_notification_commit_owner USING(true);
CREATE POLICY notification_source_lock ON security.push_registration_bindings FOR UPDATE TO nessie_notification_commit_owner USING(true) WITH CHECK(false);
GRANT SELECT,UPDATE(session_id) ON security.session_authority_bindings TO nessie_notification_commit_owner;
CREATE POLICY notification_source_metadata ON security.session_authority_bindings FOR SELECT TO nessie_notification_commit_owner USING(true);
CREATE POLICY notification_source_lock ON security.session_authority_bindings FOR UPDATE TO nessie_notification_commit_owner USING(true) WITH CHECK(false);
GRANT SELECT,UPDATE(credential_id) ON security.credential_authority_bindings TO nessie_notification_commit_owner;
CREATE POLICY notification_source_metadata ON security.credential_authority_bindings FOR SELECT TO nessie_notification_commit_owner USING(true);
CREATE POLICY notification_source_lock ON security.credential_authority_bindings FOR UPDATE TO nessie_notification_commit_owner USING(true) WITH CHECK(false);
GRANT SELECT,UPDATE(id) ON security.source_authority_grants TO nessie_notification_commit_owner;
CREATE POLICY notification_source_metadata ON security.source_authority_grants FOR SELECT TO nessie_notification_commit_owner USING(true);
CREATE POLICY notification_source_lock ON security.source_authority_grants FOR UPDATE TO nessie_notification_commit_owner USING(true) WITH CHECK(false);
GRANT SELECT,UPDATE(id) ON security.worker_boot_receipts TO nessie_notification_commit_owner;
CREATE POLICY notification_source_metadata ON security.worker_boot_receipts FOR SELECT TO nessie_notification_commit_owner USING(true);
CREATE POLICY notification_source_lock ON security.worker_boot_receipts FOR UPDATE TO nessie_notification_commit_owner USING(true) WITH CHECK(false);
GRANT SELECT,UPDATE(id) ON security.job_claim_receipts TO nessie_notification_commit_owner;
CREATE POLICY notification_source_metadata ON security.job_claim_receipts FOR SELECT TO nessie_notification_commit_owner USING(true);
CREATE POLICY notification_source_lock ON security.job_claim_receipts FOR UPDATE TO nessie_notification_commit_owner USING(true) WITH CHECK(false);
GRANT SELECT,UPDATE(id) ON security.sweep_claim_receipts TO nessie_notification_commit_owner;
CREATE POLICY notification_source_metadata ON security.sweep_claim_receipts FOR SELECT TO nessie_notification_commit_owner USING(true);
CREATE POLICY notification_source_lock ON security.sweep_claim_receipts FOR UPDATE TO nessie_notification_commit_owner USING(true) WITH CHECK(false);
GRANT SELECT,UPDATE(id) ON security.sweep_target_refs TO nessie_notification_commit_owner;
CREATE POLICY notification_source_metadata ON security.sweep_target_refs FOR SELECT TO nessie_notification_commit_owner USING(true);
CREATE POLICY notification_source_lock ON security.sweep_target_refs FOR UPDATE TO nessie_notification_commit_owner USING(true) WITH CHECK(false);
GRANT SELECT,UPDATE(singleton) ON security.scope_deployments TO nessie_notification_commit_owner;
CREATE POLICY notification_source_metadata ON security.scope_deployments FOR SELECT TO nessie_notification_commit_owner USING(true);
CREATE POLICY notification_source_lock ON security.scope_deployments FOR UPDATE TO nessie_notification_commit_owner USING(true) WITH CHECK(false);
GRANT SELECT(key_id,not_before,expires_at,revoked_at),UPDATE(key_id) ON security.scope_signing_keys TO nessie_notification_commit_owner;
CREATE POLICY notification_source_metadata ON security.scope_signing_keys FOR SELECT TO nessie_notification_commit_owner USING(true);
CREATE POLICY notification_source_lock ON security.scope_signing_keys FOR UPDATE TO nessie_notification_commit_owner USING(true) WITH CHECK(false);
-- Private source locks. Inputs below never come from a serving caller: the
-- only entry derives them from the sealed original AUTH212 request control.
CREATE FUNCTION security.lock_notification_issuer(kind text,ref uuid,fence text,actor uuid,
 version bigint,org uuid,team uuid) RETURNS timestamptz
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $issuer$
DECLARE expiry timestamptz; voice record;
BEGIN
 IF kind='human_session' THEN
  PERFORM 1 FROM public.auth_sessions WHERE id=ref AND user_id=actor AND revoked_at IS NULL FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Original notification session retired' USING ERRCODE='42501'; END IF;
  RETURN 'infinity'::timestamptz;
 ELSIF kind='agent_credential' THEN
  SELECT expires_at INTO expiry FROM public.agent_access_credentials
   WHERE id=ref AND organization_id=org AND team_id=team AND user_id=actor
    AND token_version::text=fence AND token_version=version AND isolation_state='active'
    AND revoked_at IS NULL FOR SHARE;
 ELSIF kind='voice_credential' THEN
  SELECT installation_id,session_id,expires_at INTO voice FROM public.voice_device_credentials
   WHERE id=ref AND organization_id=org AND team_id=team AND user_id=actor
    AND token_version::text=fence AND token_version=version AND isolation_state='active'
    AND revoked_at IS NULL FOR SHARE;
  IF voice.installation_id IS NULL THEN
   RAISE EXCEPTION 'Original notification voice credential retired' USING ERRCODE='42501'; END IF;
  PERFORM 1 FROM public.voice_installations WHERE id=voice.installation_id
   AND organization_id=org AND user_id=actor AND revoked_at IS NULL FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Original notification installation retired' USING ERRCODE='42501'; END IF;
  PERFORM 1 FROM public.auth_sessions WHERE id::text=voice.session_id AND user_id=actor
   AND revoked_at IS NULL FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Original notification voice session retired' USING ERRCODE='42501'; END IF;
  expiry:=voice.expires_at;
 ELSE RAISE EXCEPTION 'Original notification issuer refused' USING ERRCODE='42501'; END IF;
 IF expiry IS NULL OR expiry<=clock_timestamp() THEN
  RAISE EXCEPTION 'Original notification credential expired' USING ERRCODE='42501'; END IF;
 RETURN expiry;
END $issuer$;
ALTER FUNCTION security.lock_notification_issuer(text,uuid,text,uuid,bigint,uuid,uuid)
 OWNER TO nessie_notification_commit_owner;
REVOKE ALL ON FUNCTION security.lock_notification_issuer(text,uuid,text,uuid,bigint,uuid,uuid) FROM PUBLIC;

CREATE FUNCTION security.lock_original_notification_author(receipt_id uuid,receipt_fence text) RETURNS timestamptz
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $author$
DECLARE r security.uoa_family_use_receipts; c jsonb; binding_expiry timestamptz;
 job security.job_claim_receipts; sweep security.sweep_claim_receipts; boot security.worker_boot_receipts;
 grant_row security.source_authority_grants; source jsonb; source_table text; source_id uuid; expiry timestamptz;
 issuer_expiry timestamptz; queue_id uuid; target_id uuid;
BEGIN
 SELECT a.* INTO r FROM security.uoa_family_use_receipts a WHERE a.id=receipt_id AND a.fence=receipt_fence
  AND a.purpose='push_recipient_personal_settings' AND a.consumed_at IS NOT NULL FOR SHARE;
 IF r.id IS NULL THEN RAISE EXCEPTION 'Original notification request missing' USING ERRCODE='42501'; END IF;
 c:=r.request_control;
 IF c->>'kind' IN ('interactive_session','credential_authority') THEN
  IF c->>'kind'='interactive_session' THEN
   SELECT b.expires_at INTO binding_expiry FROM security.session_authority_bindings b
    WHERE b.session_id=(c->>'authorityRef')::uuid AND b.scope_generation=(c->>'authorityFence')::bigint
     AND b.principal_id::text=c->>'principalId' AND b.subject_version::text=c->>'subjectVersion'
     AND b.organization_id=r.organization_id AND b.team_id=r.team_id FOR SHARE;
   issuer_expiry:=security.lock_notification_issuer('human_session',(c->>'authorityRef')::uuid,
    c->>'authorityFence',(c->>'principalId')::uuid,(c->>'subjectVersion')::bigint,r.organization_id,r.team_id);
  ELSE
   SELECT b.expires_at INTO binding_expiry FROM security.credential_authority_bindings b
    WHERE b.credential_kind=c->>'issuerId' AND b.credential_id=(c->>'authorityRef')::uuid
     AND b.credential_fence=c->>'authorityFence' AND b.principal_id::text=c->>'principalId'
     AND b.subject_version::text=c->>'subjectVersion' AND b.organization_id=r.organization_id
     AND b.team_id=r.team_id FOR SHARE;
   issuer_expiry:=security.lock_notification_issuer(c->>'issuerId',(c->>'authorityRef')::uuid,
    c->>'authorityFence',(c->>'principalId')::uuid,(c->>'subjectVersion')::bigint,r.organization_id,r.team_id);
  END IF;
  IF binding_expiry IS NULL THEN
   RAISE EXCEPTION 'Original notification binding retired' USING ERRCODE='42501'; END IF;
  expiry:=LEAST(binding_expiry,issuer_expiry);
 ELSIF c->>'kind' IN ('job_receipt','sweep_receipt') THEN
  IF c->>'kind'='job_receipt' THEN
   SELECT a.* INTO job FROM security.job_claim_receipts a WHERE a.id=(c->>'authorityRef')::uuid
    AND a.fence=c->>'authorityFence' AND a.organization_id=r.organization_id AND a.team_id=r.team_id
    AND a.principal_kind='user' AND a.principal_id=c->>'principalId'
    AND a.subject_version::text=c->>'subjectVersion' AND a.settled_at IS NULL FOR SHARE;
   IF job.id IS NULL OR job.admission_expires_at IS NULL OR job.admission_digest<>job.nonce_digest THEN
    RAISE EXCEPTION 'Original notification job retired' USING ERRCODE='42501'; END IF;
   SELECT q.id INTO queue_id FROM public.queue_jobs q WHERE q.id=job.queue_job_id
    AND q.organization_id=r.organization_id AND q.team_id=r.team_id AND q.isolation_state='active'
    AND q.data_kind='TEAM_CONTENT_JOB' AND q.status='processing' AND q.attempt=job.attempt
    AND q.claim_receipt_id=job.id AND q.claim_fence=job.fence AND q.locked_until=job.lease_expires_at
    AND q.source_authority_ref=job.source_authority_ref AND q.source_authority_fence=job.source_authority_fence
    AND q.source_authority_kind=job.source_authority_kind FOR SHARE;
   IF queue_id IS NULL THEN RAISE EXCEPTION 'Original notification queue retired' USING ERRCODE='42501'; END IF;
   SELECT b.* INTO boot FROM security.worker_boot_receipts b WHERE b.id=job.worker_boot_id FOR SHARE;
   SELECT g.* INTO grant_row FROM security.source_authority_grants g WHERE g.id=job.source_authority_ref
    AND g.grant_fence=job.source_authority_fence FOR SHARE;
   expiry:=LEAST(job.lease_expires_at,job.admission_expires_at);
  ELSE
   SELECT a.* INTO sweep FROM security.sweep_claim_receipts a WHERE a.id=(c->>'authorityRef')::uuid
    AND a.fence=c->>'authorityFence' AND a.organization_id=r.organization_id AND a.team_id=r.team_id
    AND a.principal_kind='user' AND a.principal_id=c->>'principalId'
    AND a.subject_version::text=c->>'subjectVersion' AND a.settled_at IS NULL
    AND NOT a.effect_terminal FOR SHARE;
   IF sweep.id IS NULL OR sweep.admission_expires_at IS NULL OR sweep.admission_digest<>sweep.nonce_digest THEN
    RAISE EXCEPTION 'Original notification sweep retired' USING ERRCODE='42501'; END IF;
   SELECT t.id INTO target_id FROM security.sweep_target_refs t WHERE t.id=sweep.target_id
    AND t.organization_id=r.organization_id AND t.team_id=r.team_id AND t.kind=sweep.kind
    AND t.source_variant=sweep.source_variant AND t.target_table=sweep.target_table
    AND t.target_key=sweep.target_key AND t.revision=sweep.target_revision FOR SHARE;
   IF target_id IS NULL THEN RAISE EXCEPTION 'Original notification target retired' USING ERRCODE='42501'; END IF;
   CASE sweep.kind||':'||sweep.source_variant
 WHEN 'task_set_due:primary' THEN PERFORM 1 FROM public.task_sets WHERE id=sweep.target_key::uuid FOR SHARE;
 WHEN 'ticket_work_reconcile:ticket_work' THEN PERFORM 1 FROM public.agent_ticket_work WHERE id=sweep.target_key::uuid FOR SHARE;
 WHEN 'ticket_work_reconcile:ticket_policy' THEN PERFORM 1 FROM public.executor_standing_policies WHERE id=sweep.target_key::uuid FOR SHARE;
 WHEN 'ticket_work_reconcile:ticket_dead_job' THEN PERFORM 1 FROM public.queue_jobs WHERE id=sweep.target_key::uuid FOR SHARE;
 WHEN 'scheduled_trigger_due:primary' THEN PERFORM 1 FROM public.agent_triggers WHERE id=sweep.target_key::uuid FOR SHARE;
 WHEN 'agent_reminder_due:primary' THEN PERFORM 1 FROM public.agent_reminders WHERE id=sweep.target_key::uuid FOR SHARE;
 WHEN 'gmail_send_due:gmail_action' THEN PERFORM 1 FROM public.gmail_draft_actions WHERE id=sweep.target_key::uuid FOR SHARE;
 WHEN 'gmail_send_due:mailbox_send_action' THEN PERFORM 1 FROM public.mailbox_send_actions WHERE id=sweep.target_key::uuid FOR SHARE;
 WHEN 'dashboard_source_due:primary' THEN PERFORM 1 FROM public.dashboard_data_sources WHERE id=sweep.target_key::uuid FOR SHARE;
 WHEN 'board_source_due:primary' THEN PERFORM 1 FROM public.board_sources WHERE id=sweep.target_key::uuid FOR SHARE;
 WHEN 'board_webhook_renew_due:primary' THEN PERFORM 1 FROM public.board_sources WHERE id=sweep.target_key::uuid FOR SHARE;
 WHEN 'failed_trigger_delivery:primary' THEN PERFORM 1 FROM public.agent_trigger_deliveries WHERE id=sweep.target_key::uuid FOR SHARE;
 WHEN 'agent_delegation_reconcile:primary' THEN PERFORM 1 FROM public.agent_delegations WHERE id=sweep.target_key::uuid FOR SHARE;
 WHEN 'mailbox_dispatch:primary' THEN PERFORM 1 FROM public.agent_mailbox_messages WHERE id=sweep.target_key::uuid FOR SHARE;
 WHEN 'pending_thread_batch:primary' THEN PERFORM 1 FROM public.run_thread_pending_messages WHERE seq=sweep.target_key::bigint FOR SHARE;
 WHEN 'comms_subscription_renew:primary' THEN PERFORM 1 FROM public.comms_subscriptions WHERE id=sweep.target_key::uuid FOR SHARE;
 WHEN 'comms_incremental_due:primary' THEN PERFORM 1 FROM public.comms_connections WHERE id=sweep.target_key::uuid FOR SHARE;
 WHEN 'comms_endpoint_due:primary' THEN PERFORM 1 FROM public.comms_endpoints WHERE id=sweep.target_key::uuid FOR SHARE;
 WHEN 'comms_meta_verify_due:primary' THEN PERFORM 1 FROM public.comms_meta_page_connections WHERE id=sweep.target_key::uuid FOR SHARE;
 WHEN 'deepwater_watch_due:primary' THEN PERFORM 1 FROM public.product_integration_runs WHERE id=sweep.target_key::uuid FOR SHARE;
 WHEN 'deepwater_unconfirmed_reap:primary' THEN PERFORM 1 FROM public.product_integration_runs WHERE id=sweep.target_key::uuid FOR SHARE;
 WHEN 'deepcrm_tools_due:primary' THEN PERFORM 1 FROM public.product_team_enablements WHERE id=sweep.target_key::uuid FOR SHARE;
 WHEN 'reconcile_contacts:primary' THEN PERFORM 1 FROM public.comms_contact_identities WHERE id=sweep.target_key::uuid FOR SHARE;
 ELSE RAISE EXCEPTION 'Original notification target kind refused' USING ERRCODE='42501'; END CASE;
IF NOT FOUND THEN RAISE EXCEPTION 'Original notification target missing' USING ERRCODE='42501'; END IF;
   SELECT b.* INTO boot FROM security.worker_boot_receipts b WHERE b.id=sweep.worker_boot_id FOR SHARE;
   SELECT g.* INTO grant_row FROM security.source_authority_grants g WHERE g.id=sweep.source_authority_ref
    AND g.grant_fence=sweep.source_authority_fence FOR SHARE;
   expiry:=LEAST(sweep.lease_expires_at,sweep.admission_expires_at);
  END IF;
  IF boot.id IS NULL OR boot.revoked_at IS NOT NULL OR grant_row.id IS NULL
   OR grant_row.mode NOT IN ('interactive','configured') OR grant_row.principal_kind<>'user'
   OR grant_row.principal_id IS DISTINCT FROM c->>'principalId'
   OR grant_row.subject_version::text IS DISTINCT FROM c->>'subjectVersion'
   OR grant_row.organization_id<>r.organization_id OR grant_row.team_id<>r.team_id
   OR grant_row.external_org_id IS DISTINCT FROM r.external_org_id
   OR grant_row.external_team_id IS DISTINCT FROM r.external_team_id
   OR grant_row.uoa_subject IS DISTINCT FROM c->>'uoaSubject'
   OR grant_row.uoa_token_version::text IS DISTINCT FROM c->>'uoaTokenVersion'
   OR grant_row.revoked_at IS NOT NULL OR NOT EXISTS(SELECT 1 FROM security.scope_deployments d
    WHERE d.singleton AND d.active AND d.audience=boot.deployment_audience AND d.generation=boot.generation) THEN
   RAISE EXCEPTION 'Original notification source retired' USING ERRCODE='42501'; END IF;
  issuer_expiry:=security.lock_notification_issuer(grant_row.issuing_authority_kind,
   grant_row.issuing_authority_ref,grant_row.issuing_authority_fence,grant_row.authorizer_user_id,
   grant_row.subject_version,r.organization_id,r.team_id);
  IF grant_row.mode='configured' THEN
   source_table:=security.configured_source_table(grant_row.source_kind);
   IF source_table IS NULL THEN RAISE EXCEPTION 'Original configured source refused' USING ERRCODE='42501'; END IF;
   EXECUTE format('SELECT id FROM public.%I WHERE id=$1 AND organization_id=$2 AND team_id=$3
    AND isolation_state=''active'' AND source_authority_generation=$4 AND source_authority_ref=$5
    AND source_authority_fence=$6 FOR SHARE',source_table)
    INTO source_id USING grant_row.source_ref,r.organization_id,r.team_id,grant_row.source_generation,
     grant_row.id,grant_row.grant_fence;
   IF source_id IS NULL THEN RAISE EXCEPTION 'Original configured generation retired' USING ERRCODE='42501'; END IF;
   IF grant_row.source_kind='board_source' THEN
    PERFORM 1 FROM public.board_source_connections p JOIN public.board_sources b ON b.connection_id=p.id
     WHERE b.id=source_id AND p.organization_id=r.organization_id AND p.team_id=r.team_id
      AND p.isolation_state='active' FOR SHARE OF p;
    IF NOT FOUND THEN RAISE EXCEPTION 'Original board connection retired' USING ERRCODE='42501'; END IF;
   END IF;
   source:=security.configured_source_metadata(grant_row.source_kind,grant_row.source_ref);
   IF source IS NULL OR source->>'generation' IS DISTINCT FROM grant_row.source_generation::text
    OR source->>'active' IS DISTINCT FROM 'true' THEN
    RAISE EXCEPTION 'Original configured source inactive' USING ERRCODE='42501'; END IF;
  END IF;
  expiry:=LEAST(expiry,boot.expires_at,COALESCE(grant_row.expires_at,'infinity'::timestamptz),issuer_expiry);
  IF security.source_authority_active(grant_row.id,grant_row.grant_fence,r.organization_id,r.team_id,
   'user',grant_row.principal_id,grant_row.subject_version::text) IS DISTINCT FROM true THEN
   RAISE EXCEPTION 'Original notification grant retired' USING ERRCODE='42501'; END IF;
 ELSE RAISE EXCEPTION 'Original notification author refused' USING ERRCODE='42501'; END IF;
 expiry:=LEAST(expiry,to_timestamp((c->>'expiresAt')::numeric/1000));
 IF expiry IS NULL OR expiry<=clock_timestamp() OR security.auth_family_request_active(c) IS DISTINCT FROM true THEN
  RAISE EXCEPTION 'Original notification author expired' USING ERRCODE='42501'; END IF;
 RETURN expiry;
END $author$;
ALTER FUNCTION security.lock_original_notification_author(uuid,text) OWNER TO nessie_notification_commit_owner;
REVOKE ALL ON FUNCTION security.lock_original_notification_author(uuid,text) FROM PUBLIC;

-- Attention discovery exports only the target of this actual original queue
-- claim. The recipient's separate admission owns every title-bearing read.
GRANT EXECUTE ON FUNCTION security.mcp_original_job_wall_clock(jsonb)
 TO nessie_notification_commit_owner;
CREATE FUNCTION security.original_notification_attention_target() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $attention$
DECLARE s jsonb:=security.require_team_scope(); original_claim security.job_claim_receipts;
 native_payload jsonb; target jsonb;
BEGIN
 IF s->>'authorityKind'<>'job_claim' OR s->>'principalKind'<>'user' THEN
  RAISE EXCEPTION 'Original attention claim required' USING ERRCODE='42501'; END IF;
 SELECT c.* INTO original_claim FROM security.job_claim_receipts c
  WHERE c.id=(s->>'authorityRef')::uuid AND c.fence=s->>'authorityFence'
   AND c.organization_id::text=s->>'organizationId' AND c.team_id::text=s->>'teamId'
   AND c.principal_kind='user' AND c.principal_id=s->>'principalId'
   AND c.subject_version::text=s->>'subjectVersion' AND c.settled_at IS NULL FOR SHARE;
 IF original_claim.id IS NULL THEN
  RAISE EXCEPTION 'Original attention claim retired' USING ERRCODE='42501'; END IF;
 SELECT q.payload INTO native_payload FROM public.queue_jobs q
  WHERE q.id=original_claim.queue_job_id AND q.claim_receipt_id=original_claim.id
   AND q.claim_fence=original_claim.fence AND q.organization_id=original_claim.organization_id
   AND q.team_id=original_claim.team_id AND q.isolation_state='active'
   AND q.data_kind='TEAM_CONTENT_JOB' AND q.status='processing' AND q.topic='attention.dispatch'
   AND q.attempt=original_claim.attempt AND q.locked_until=original_claim.lease_expires_at
   AND q.authorizer_user_id::text=original_claim.principal_id
   AND q.source_authority_ref=original_claim.source_authority_ref
   AND q.source_authority_fence=original_claim.source_authority_fence
   AND q.source_authority_kind=original_claim.source_authority_kind FOR SHARE;
 IF native_payload IS NULL OR jsonb_typeof(native_payload)<>'object'
  OR NOT native_payload ? 'alertId' OR jsonb_typeof(native_payload->'alertId')<>'string'
  OR EXISTS(SELECT 1 FROM jsonb_object_keys(native_payload) k WHERE k<>'alertId') THEN
  RAISE EXCEPTION 'Original attention grammar refused' USING ERRCODE='42501'; END IF;
 SELECT jsonb_build_object('alertId',a.id,'organizationId',a.organization_id,'teamId',a.team_id,'userId',a.user_id)
  INTO target FROM public.user_alerts a WHERE a.id=(native_payload->>'alertId')::uuid
   AND a.organization_id=original_claim.organization_id AND a.team_id=original_claim.team_id
   AND a.isolation_state='active' AND a.read_at IS NULL FOR SHARE;
 PERFORM security.require_team_scope();
 IF security.mcp_original_job_wall_clock(security.verified_team_frame()) IS DISTINCT FROM true THEN
  RAISE EXCEPTION 'Original attention claim expired' USING ERRCODE='42501'; END IF;
 RETURN target;
END $attention$;
ALTER FUNCTION security.original_notification_attention_target() OWNER TO nessie_notification_commit_owner;
REVOKE ALL ON FUNCTION security.original_notification_attention_target() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.original_notification_attention_target() TO nessie_runtime;
ALTER FUNCTION security.check_closed_catalogue(text) RENAME TO check_before_notification_commit_catalogue;
REVOKE ALL ON FUNCTION security.check_before_notification_commit_catalogue(text)
 FROM nessie_runtime,nessie_auth_control,nessie_policy_control,nessie_dispatch_control,nessie_descriptor_control;
DELETE FROM security.protected_catalogue WHERE schema_name='security' AND object_kind='function'
 AND object_name='check_closed_catalogue' AND signature='25';
CREATE FUNCTION security.check_closed_catalogue(expected_class text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER STABLE SET search_path=pg_catalog,security AS $catalogue$
BEGIN
 IF NOT security.check_before_notification_commit_catalogue(expected_class) THEN RETURN false; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='nessie_notification_commit_owner'
  AND NOT rolcanlogin AND NOT rolsuper AND NOT rolcreatedb AND NOT rolcreaterole
  AND NOT rolreplication AND NOT rolbypassrls AND NOT rolinherit)
  OR EXISTS(SELECT 1 FROM pg_auth_members WHERE roleid=(SELECT oid FROM pg_roles
   WHERE rolname='nessie_notification_commit_owner') OR member=(SELECT oid FROM pg_roles
   WHERE rolname='nessie_notification_commit_owner')) THEN RETURN false; END IF;
 RETURN true;
END $catalogue$;
ALTER FUNCTION security.check_closed_catalogue(text) OWNER TO nessie_catalogue_guard;
REVOKE ALL ON FUNCTION security.check_closed_catalogue(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.check_closed_catalogue(text)
 TO nessie_runtime,nessie_auth_control,nessie_policy_control,nessie_dispatch_control,nessie_descriptor_control;

INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,signature,definition_digest,privilege_digest) SELECT 'security',p.proname,'function',p.proargtypes::text,security.function_contract_digest(p.oid),encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex') FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security' AND p.proname IN ('lock_notification_issuer','lock_original_notification_author','original_notification_attention_target','check_before_notification_commit_catalogue','check_closed_catalogue');
UPDATE security.protected_catalogue r SET definition_digest=security.function_contract_digest(p.oid),privilege_digest=encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex') FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security' AND p.proname IN ('require_team_scope','verified_scope','verified_team_frame','auth_family_request_active','auth_recipient_session_binding','source_authority_active','configured_source_table','configured_source_metadata','mcp_original_job_wall_clock') AND r.schema_name=n.nspname AND r.object_name=p.proname AND r.object_kind='function' AND r.signature=p.proargtypes::text;
SELECT security.record_table_contracts('public',ARRAY['agent_access_credentials','agent_delegations','agent_mailbox_messages','agent_reminders','agent_ticket_work','agent_todos','agent_trigger_deliveries','agent_triggers','auth_sessions','board_source_connections','board_sources','comms_connections','comms_contact_identities','comms_endpoints','comms_meta_page_connections','comms_subscriptions','dashboard_data_sources','device_tokens','executor_standing_policies','gmail_draft_actions','mailbox_send_actions','organizations','outcome_jobs','product_integration_runs','product_team_enablements','queue_jobs','refresh_tokens','run_thread_pending_messages','task_sets','teams','uoa_session_credentials','user_alerts','users','voice_device_credentials','voice_installations','web_push_subscriptions','workflow_installations']);
SELECT security.record_table_contracts('security',ARRAY['credential_authority_bindings','job_claim_receipts','notification_producer_commits','push_registration_bindings','scope_deployments','scope_signing_keys','session_authority_bindings','source_authority_grants','sweep_claim_receipts','sweep_target_refs','uoa_family_use_receipts','worker_boot_receipts']);
