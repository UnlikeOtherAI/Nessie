CREATE TABLE security.notification_endpoint_writes (
 endpoint_kind text NOT NULL CHECK(endpoint_kind IN ('native','web')),endpoint_id uuid NOT NULL,
 backend_pid integer NOT NULL,full_xid text NOT NULL,original_scope jsonb NOT NULL,push_generation bigint NOT NULL,
 PRIMARY KEY(endpoint_kind,endpoint_id,backend_pid,full_xid)
);
-- @ENDPOINT_INGRESS_TABLE@
CREATE FUNCTION security.capture_notification_endpoint_write() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $write$
DECLARE kind text;s jsonb:=security.verified_scope();issued bigint;
BEGIN
 kind:=CASE TG_TABLE_NAME WHEN 'device_tokens' THEN 'native' WHEN 'web_push_subscriptions' THEN 'web' END;
 IF TG_TABLE_SCHEMA<>'public' OR kind IS NULL THEN
  RAISE EXCEPTION 'Original notification endpoint ingress refused' USING ERRCODE='42501'; END IF;
 -- Offline fixture/metadata lifecycle writes never pretend to be an interactive registration.
 IF s IS NULL OR s->>'authorityKind'<>'human_session' OR s->>'principalKind'<>'user'
  OR s->>'organizationId' IS DISTINCT FROM NEW.organization_id::text
  OR s->>'principalId' IS DISTINCT FROM NEW.user_id::text THEN RETURN NEW;END IF;
 SELECT g.push_generation INTO issued FROM security.notification_session_generations g
  WHERE g.session_id=(s->>'authorityRef')::uuid AND g.scope_generation=(s->>'authorityFence')::bigint
   AND g.organization_id=NEW.organization_id AND g.team_id::text=s->>'teamId' AND g.user_id=NEW.user_id
   AND g.subject_version::text=s->>'subjectVersion';
 IF issued IS NULL THEN RETURN NEW;END IF;
 IF kind='native' AND (NEW.inactive_at IS NOT NULL OR NEW.registration_version<>issued) THEN RETURN NEW;END IF;
 INSERT INTO security.notification_endpoint_writes(endpoint_kind,endpoint_id,backend_pid,full_xid,original_scope,push_generation)
 VALUES(kind,NEW.id,pg_backend_pid(),pg_current_xact_id()::text,s,issued)
 ON CONFLICT(endpoint_kind,endpoint_id,backend_pid,full_xid) DO UPDATE SET
  original_scope=EXCLUDED.original_scope,push_generation=EXCLUDED.push_generation;
 RETURN NEW;
END $write$;
ALTER FUNCTION security.capture_notification_endpoint_write() OWNER TO nessie_notification_commit_owner;
REVOKE ALL ON FUNCTION security.capture_notification_endpoint_write() FROM PUBLIC;
CREATE TRIGGER original_notification_endpoint_write AFTER INSERT OR UPDATE ON public.device_tokens
 FOR EACH ROW EXECUTE FUNCTION security.capture_notification_endpoint_write();
CREATE TRIGGER original_notification_endpoint_write AFTER INSERT OR UPDATE ON public.web_push_subscriptions
 FOR EACH ROW EXECUTE FUNCTION security.capture_notification_endpoint_write();
CREATE FUNCTION security.notification_endpoint_written_here(kind text,target uuid,c jsonb) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $written$
BEGIN
 RETURN EXISTS(SELECT 1 FROM security.notification_endpoint_writes w WHERE w.endpoint_kind=kind AND w.endpoint_id=target
  AND w.backend_pid=pg_backend_pid() AND w.full_xid=pg_current_xact_id()::text
  AND w.original_scope->>'authorityKind'='human_session' AND w.original_scope->>'principalKind'='user'
  AND w.original_scope->>'organizationId'=c->>'organizationId' AND w.original_scope->>'teamId'=c->>'teamId'
  AND w.original_scope->>'principalId'=c->>'principalId' AND w.original_scope->>'subjectVersion'=c->>'subjectVersion'
  AND w.original_scope->>'authorityRef'=c->>'authorityRef' AND w.original_scope->>'authorityFence'=c->>'authorityFence'
  AND w.push_generation=security.original_session_push_generation());
END $written$;
ALTER FUNCTION security.notification_endpoint_written_here(text,uuid,jsonb) OWNER TO nessie_notification_commit_owner;
REVOKE ALL ON FUNCTION security.notification_endpoint_written_here(text,uuid,jsonb) FROM PUBLIC;
