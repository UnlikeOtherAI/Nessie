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

ALTER TABLE security.uoa_family_use_receipts ADD COLUMN registration_handoff_generation bigint
 CHECK(registration_handoff_generation>=0);
ALTER TABLE security.uoa_family_use_receipts ADD COLUMN execution_origin_claim_id uuid
 REFERENCES security.notification_execution_origins(claim_id) ON DELETE CASCADE;
GRANT UPDATE(registration_handoff_generation) ON security.uoa_family_use_receipts TO nessie_auth_broker_owner;
GRANT UPDATE(execution_origin_claim_id) ON security.uoa_family_use_receipts TO nessie_auth_broker_owner;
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

-- Capture handoff before the UOA/settings await, inside the original fixed RPC.
ALTER FUNCTION security.auth_begin_purpose_capability(jsonb) RENAME TO auth_begin_before_notification_commit;
REVOKE ALL ON FUNCTION security.auth_begin_before_notification_commit(jsonb) FROM nessie_auth_control;
DELETE FROM security.protected_catalogue WHERE schema_name='security' AND object_kind='function'
 AND object_name='auth_begin_purpose_capability' AND signature='3802';
CREATE FUNCTION security.auth_begin_purpose_capability(input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $capture$
DECLARE result jsonb; receipt security.uoa_family_use_receipts; registration security.push_registration_bindings;
 original security.notification_execution_origins;
BEGIN
 result:=security.auth_begin_before_notification_commit(input);
 IF input->>'purpose' IS DISTINCT FROM 'push_recipient_personal_settings' OR input ? 'receiptId'
  OR result IS NULL THEN RETURN result; END IF;
 SELECT r.* INTO receipt FROM security.uoa_family_use_receipts r WHERE r.id=(result->>'id')::uuid
  AND r.fence=result->>'fence' AND r.purpose='push_recipient_personal_settings' AND r.consumed_at IS NULL FOR UPDATE;
 SELECT b.* INTO registration FROM security.push_registration_bindings b
  WHERE b.endpoint_kind=receipt.endpoint_kind AND b.endpoint_id=receipt.endpoint_id
   AND b.organization_id=receipt.organization_id AND b.team_id=receipt.team_id AND b.user_id=receipt.user_id
   AND b.session_id=receipt.session_id AND b.scope_generation=receipt.scope_generation
   AND b.family_id=receipt.family_id AND b.selection_generation=receipt.selection_generation
   AND b.revoked_at IS NULL FOR SHARE;
 IF receipt.id IS NULL OR registration.endpoint_id IS NULL OR receipt.expires_at<=clock_timestamp()
  OR receipt.registration_handoff_generation IS NOT NULL THEN
  RAISE EXCEPTION 'Original recipient registration changed' USING ERRCODE='42501'; END IF;
 UPDATE security.uoa_family_use_receipts SET registration_handoff_generation=registration.handoff_generation
  WHERE id=receipt.id AND registration_handoff_generation IS NULL;
 IF receipt.request_control->>'kind'='job_receipt' THEN
   SELECT o.* INTO original FROM security.notification_execution_origins o
    WHERE o.claim_id=(receipt.request_control->>'authorityRef')::uuid
     AND o.claim_fence=receipt.request_control->>'authorityFence'
     AND o.organization_id=receipt.organization_id AND o.team_id=receipt.team_id
     AND o.principal_id=receipt.request_control->>'principalId'
     AND o.subject_version::text=receipt.request_control->>'subjectVersion';
   IF original.claim_id IS NULL THEN
    RAISE EXCEPTION 'Original notification parents were not captured' USING ERRCODE='42501'; END IF;
   UPDATE security.uoa_family_use_receipts SET execution_origin_claim_id=original.claim_id WHERE id=receipt.id;
 END IF;
 RETURN result;
END $capture$;
ALTER FUNCTION security.auth_begin_purpose_capability(jsonb) OWNER TO nessie_auth_broker_owner;
REVOKE ALL ON FUNCTION security.auth_begin_purpose_capability(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.auth_begin_purpose_capability(jsonb) TO nessie_auth_control;

-- @NOTIFICATION_METADATA_GRANTS@
-- @NOTIFICATION_SOURCE_LOCKS@
-- @NOTIFICATION_EXECUTION_LOCKS@

CREATE FUNCTION security.original_notification_pins(receipt_id uuid,receipt_fence text) RETURNS timestamptz
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $pins$
DECLARE r security.uoa_family_use_receipts; s jsonb:=security.require_team_scope(); f jsonb:=security.verified_team_frame();
 registration security.push_registration_bindings; family record; local_token record; expiry timestamptz;
 author_expiry timestamptz; signing record; binding_expiry timestamptz; recipient jsonb;
BEGIN
 SELECT a.* INTO r FROM security.uoa_family_use_receipts a WHERE a.id=receipt_id AND a.fence=receipt_fence
  AND a.purpose='push_recipient_personal_settings' AND a.consumed_at IS NOT NULL FOR SHARE;
 IF r.id IS NULL OR r.registration_handoff_generation IS NULL OR s->>'principalKind'<>'user'
  OR s->>'authorityKind'<>'human_session' OR s->>'principalId' IS DISTINCT FROM r.user_id::text
  OR s->>'organizationId' IS DISTINCT FROM r.organization_id::text OR s->>'teamId' IS DISTINCT FROM r.team_id::text
  OR s->>'authorityRef' IS DISTINCT FROM r.session_id::text OR s->>'authorityFence' IS DISTINCT FROM r.scope_generation::text
  OR s->>'subjectVersion' IS DISTINCT FROM r.subject_version::text
  OR s->>'externalOrganizationId' IS DISTINCT FROM r.external_org_id
  OR s->>'externalTeamId' IS DISTINCT FROM r.external_team_id
  OR r.request_control->>'organizationId' IS DISTINCT FROM r.organization_id::text
  OR r.request_control->>'teamId' IS DISTINCT FROM r.team_id::text
  OR r.request_control->>'externalOrganizationId' IS DISTINCT FROM r.external_org_id
  OR r.request_control->>'externalTeamId' IS DISTINCT FROM r.external_team_id THEN
  RAISE EXCEPTION 'Original recipient source refused' USING ERRCODE='42501'; END IF;
 -- Fixed order; these locks conflict with real retirement and selection writes.
 PERFORM 1 FROM security.scope_deployments WHERE singleton AND active FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Original deployment retired' USING ERRCODE='42501'; END IF;
 SELECT expires_at,not_before,revoked_at INTO signing FROM security.scope_signing_keys WHERE key_id=f->>20 FOR SHARE;
 PERFORM 1 FROM public.organizations WHERE id=r.organization_id FOR SHARE;
 PERFORM 1 FROM public.teams WHERE id=r.team_id AND organization_id=r.organization_id FOR SHARE;
 PERFORM 1 FROM public.users WHERE id=ANY(ARRAY[r.user_id,(r.request_control->>'principalId')::uuid]) ORDER BY id FOR SHARE;
 PERFORM 1 FROM public.auth_sessions WHERE id=r.session_id FOR SHARE;
 SELECT b.expires_at INTO binding_expiry FROM security.session_authority_bindings b
  WHERE b.session_id=r.session_id AND b.scope_generation=r.scope_generation FOR SHARE;
 IF binding_expiry IS NULL THEN RAISE EXCEPTION 'Original recipient binding retired' USING ERRCODE='42501'; END IF;
 SELECT family_id,user_id,subject,organization_id,team_id,token_version,generation,last_local_token_id,
  refresh_token_expires_at INTO family FROM public.uoa_session_credentials WHERE family_id=r.family_id FOR SHARE;
 SELECT id,user_id,session_id,family_id,expires_at,revoked_at INTO local_token FROM public.refresh_tokens
  WHERE id=family.last_local_token_id FOR SHARE;
 SELECT b.* INTO registration FROM security.push_registration_bindings b
  WHERE b.endpoint_kind=r.endpoint_kind AND b.endpoint_id=r.endpoint_id FOR SHARE;
 IF r.endpoint_kind='native' THEN
  PERFORM 1 FROM public.device_tokens WHERE id=r.endpoint_id AND organization_id=r.organization_id
   AND user_id=r.user_id AND inactive_at IS NULL FOR SHARE;
 ELSE
  PERFORM 1 FROM public.web_push_subscriptions WHERE id=r.endpoint_id AND organization_id=r.organization_id
   AND user_id=r.user_id FOR SHARE;
 END IF;
 IF NOT FOUND OR family.family_id IS NULL OR family.user_id<>r.user_id OR family.subject<>r.uoa_subject
  OR family.organization_id<>r.external_org_id OR family.team_id<>r.external_team_id
  OR family.token_version<>r.uoa_token_version OR family.generation<>r.family_generation+1
  OR local_token.id IS NULL OR local_token.user_id<>r.user_id OR local_token.session_id<>r.session_id
  OR local_token.family_id<>r.family_id OR local_token.revoked_at IS NOT NULL
  OR registration.endpoint_id IS NULL OR registration.revoked_at IS NOT NULL
  OR registration.organization_id<>r.organization_id OR registration.team_id<>r.team_id OR registration.user_id<>r.user_id
  OR registration.session_id<>r.session_id OR registration.scope_generation<>r.scope_generation
  OR registration.family_id<>r.family_id OR registration.selection_generation<>r.selection_generation
  OR registration.handoff_generation<>r.registration_handoff_generation THEN
  RAISE EXCEPTION 'Original family or registration retired' USING ERRCODE='42501'; END IF;
 -- Reuse the canonical exact SID/generation projection, whose owner reads only
 -- authority metadata. The AUTH-only endpoint checker requires an auth-control
 -- frame; this content transaction instead locks and verifies its own original
 -- endpoint above, without installing a replacement auth frame.
 recipient:=security.auth_recipient_session_binding(r.session_id,r.scope_generation,r.organization_id,r.team_id,r.user_id);
 IF recipient IS NULL OR recipient->>'subject_version' IS DISTINCT FROM r.subject_version::text
  OR recipient->>'uoa_token_version' IS DISTINCT FROM r.uoa_token_version::text
  OR recipient->>'uoa_subject' IS DISTINCT FROM r.uoa_subject
  OR recipient->>'external_org_id' IS DISTINCT FROM r.external_org_id
  OR recipient->>'external_team_id' IS DISTINCT FROM r.external_team_id THEN
  RAISE EXCEPTION 'Original recipient session retired' USING ERRCODE='42501'; END IF;
 author_expiry:=security.lock_original_notification_author(r.id,r.fence);
 expiry:=LEAST(r.expires_at,to_timestamp((r.request_control->>'expiresAt')::numeric/1000),
  to_timestamp((s->>'expiresAt')::numeric/1000),binding_expiry,(recipient->>'expires_at')::timestamptz,family.refresh_token_expires_at,
  local_token.expires_at,author_expiry,signing.expires_at);
 IF expiry IS NULL OR expiry<=clock_timestamp() OR signing.expires_at IS NULL
  OR family.refresh_token_expires_at IS NULL OR local_token.expires_at IS NULL
  OR signing.revoked_at IS NOT NULL OR signing.not_before>clock_timestamp() THEN
  RAISE EXCEPTION 'Original notification clock expired' USING ERRCODE='42501'; END IF;
 IF NOT security.auth_family_request_active(r.request_control) THEN
  RAISE EXCEPTION 'Original notification author retired' USING ERRCODE='42501'; END IF;
 IF NOT security.lock_original_notification_execution(r.id,r.fence) THEN
  RAISE EXCEPTION 'Original notification execution retired' USING ERRCODE='42501'; END IF;
 RETURN expiry;
END $pins$;
ALTER FUNCTION security.original_notification_pins(uuid,text) OWNER TO nessie_notification_commit_owner;
REVOKE ALL ON FUNCTION security.original_notification_pins(uuid,text) FROM PUBLIC;

CREATE FUNCTION security.capture_original_notification_commit(receipt_id uuid,receipt_fence text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $effect$
DECLARE r security.uoa_family_use_receipts; s jsonb:=security.require_team_scope(); p security.notification_producer_commits;
 expiry timestamptz;
BEGIN
 SELECT a.* INTO r FROM security.uoa_family_use_receipts a WHERE a.id=receipt_id AND a.fence=receipt_fence
  AND a.purpose='push_recipient_personal_settings' AND a.consumed_at IS NOT NULL;
 IF r.id IS NULL OR s->>'authorityKind'<>'human_session' OR s->>'principalKind'<>'user'
  OR s->>'organizationId' IS DISTINCT FROM r.organization_id::text OR s->>'teamId' IS DISTINCT FROM r.team_id::text
  OR s->>'principalId' IS DISTINCT FROM r.user_id::text OR s->>'authorityRef' IS DISTINCT FROM r.session_id::text
  OR s->>'authorityFence' IS DISTINCT FROM r.scope_generation::text THEN
  RAISE EXCEPTION 'Original registered effect refused' USING ERRCODE='42501'; END IF;
 SELECT a.* INTO p FROM security.notification_producer_commits a WHERE a.receipt_id=r.id;
 IF p.receipt_id IS NOT NULL AND (p.backend_pid<>pg_backend_pid() OR p.full_xid<>pg_current_xact_id()::text
  OR p.receipt_fence<>r.fence) THEN
  RAISE EXCEPTION 'Original notification receipt already used' USING ERRCODE='42501'; END IF;
 IF p.receipt_id IS NULL THEN
  INSERT INTO security.notification_producer_commits(receipt_id,receipt_fence,backend_pid,full_xid,
   organization_id,team_id,user_id,session_id,scope_generation,expires_at)
  VALUES(r.id,r.fence,pg_backend_pid(),pg_current_xact_id()::text,r.organization_id,r.team_id,r.user_id,
   r.session_id,r.scope_generation,r.expires_at);
 END IF;
 expiry:=security.original_notification_pins(r.id,r.fence);
 IF expiry<=clock_timestamp() THEN RAISE EXCEPTION 'Original notification effect expired' USING ERRCODE='42501'; END IF;
 RETURN true;
END $effect$;
ALTER FUNCTION security.capture_original_notification_commit(uuid,text) OWNER TO nessie_notification_commit_owner;
REVOKE ALL ON FUNCTION security.capture_original_notification_commit(uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.capture_original_notification_commit(uuid,text) TO nessie_runtime;

CREATE FUNCTION security.recheck_original_notification_commit() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $commit$
DECLARE expiry timestamptz; s jsonb:=security.require_team_scope();
BEGIN
 IF NEW.backend_pid<>pg_backend_pid() OR NEW.full_xid<>pg_current_xact_id()::text
  OR NEW.organization_id::text IS DISTINCT FROM s->>'organizationId' OR NEW.team_id::text IS DISTINCT FROM s->>'teamId'
  OR NEW.user_id::text IS DISTINCT FROM s->>'principalId' OR NEW.session_id::text IS DISTINCT FROM s->>'authorityRef'
  OR NEW.scope_generation::text IS DISTINCT FROM s->>'authorityFence' THEN
  RAISE EXCEPTION 'Original notification commit frame changed' USING ERRCODE='42501'; END IF;
 expiry:=security.original_notification_pins(NEW.receipt_id,NEW.receipt_fence);
 IF NEW.expires_at<=clock_timestamp() OR expiry<=clock_timestamp() THEN
  RAISE EXCEPTION 'Original notification commit expired' USING ERRCODE='42501'; END IF;
 RETURN NULL;
END $commit$;
ALTER FUNCTION security.recheck_original_notification_commit() OWNER TO nessie_notification_commit_owner;
REVOKE ALL ON FUNCTION security.recheck_original_notification_commit() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER original_notification_commit AFTER INSERT ON security.notification_producer_commits
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.recheck_original_notification_commit();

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
-- @NOTIFICATION_CATALOGUE_REGISTRATION@
