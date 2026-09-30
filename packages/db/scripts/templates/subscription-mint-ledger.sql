-- Permanent original mint addresses, including attempts that never published a pointer.
ALTER TABLE public.model_subscription_vault_tombstones ADD COLUMN mint_reservation_id uuid,
 ADD COLUMN last_erased_at timestamp(3), ADD COLUMN next_erasure_at timestamp(3);
ALTER TABLE security.subscription_credential_origins
 ADD COLUMN reservation_id uuid UNIQUE,
 ADD COLUMN reservation_state text NOT NULL DEFAULT 'published'
  CHECK(reservation_state IN ('reserved','published','retired')),
 ADD COLUMN reservation_expires_at timestamptz,
 ADD COLUMN expected_epoch integer,
 ADD COLUMN prior_credential_id uuid,
 ADD COLUMN prior_vault_secret_name text,
 ADD COLUMN prior_vault_reference text,
 ADD COLUMN mint_tombstone_id uuid,
 ADD COLUMN effect_backend_pid integer,
 ADD COLUMN effect_full_xid text,
 ADD COLUMN retired_at timestamptz;
UPDATE security.subscription_credential_origins o SET reservation_state='retired',retired_at=clock_timestamp()
 WHERE NOT EXISTS(SELECT 1 FROM public.model_subscription_credentials c WHERE c.id=o.credential_id
  AND c.subscription_id=o.subscription_id AND c.organization_id=o.organization_id AND c.team_id=o.team_id
  AND c.vault_secret_name=o.vault_secret_name AND c.isolation_state='active');
-- A prior erasure did not prove that every original external writer settled.
-- Reopen only a fully captured retired address, never a guessed legacy name.
UPDATE public.model_subscription_vault_tombstones t SET last_erased_at=t.deleted_at,
 next_erasure_at=clock_timestamp()+interval '10 minutes',deleted_at=NULL
 FROM security.subscription_credential_origins o WHERE t.deleted_at IS NOT NULL AND t.retirement_captured
  AND t.isolation_state='active' AND o.reservation_state='retired' AND o.credential_id=t.credential_id
  AND o.subscription_id=t.subscription_id AND o.organization_id=t.organization_id AND o.team_id=t.team_id
  AND o.user_id=t.user_id AND o.vault_secret_name=t.vault_secret_name;
GRANT EXECUTE ON FUNCTION security.require_team_scope() TO nessie_reference_guard_owner;
GRANT UPDATE(reservation_state,retired_at,effect_backend_pid,effect_full_xid)
 ON security.subscription_credential_origins TO nessie_reference_guard_owner;
GRANT SELECT(credential_epoch,updated_at) ON public.model_subscriptions TO nessie_reference_guard_owner;
GRANT UPDATE(credential_epoch,updated_at) ON public.model_subscriptions TO nessie_reference_guard_owner;
CREATE POLICY original_subscription_mint_update ON public.model_subscriptions FOR UPDATE
 TO nessie_reference_guard_owner USING(isolation_state='active') WITH CHECK(isolation_state='active');
GRANT SELECT(vault_reference,expires_at) ON public.model_subscription_credentials TO nessie_reference_guard_owner;
GRANT INSERT,DELETE ON public.model_subscription_credentials TO nessie_reference_guard_owner;
CREATE POLICY original_subscription_mint_insert ON public.model_subscription_credentials FOR INSERT
 TO nessie_reference_guard_owner WITH CHECK(isolation_state='active');
CREATE POLICY original_subscription_mint_delete ON public.model_subscription_credentials FOR DELETE
 TO nessie_reference_guard_owner USING(isolation_state='active');
GRANT SELECT(id,organization_id,team_id,isolation_state,user_id,subscription_id,credential_id,vault_secret_name,
 retirement_captured,mint_reservation_id,deleted_at) ON public.model_subscription_vault_tombstones
 TO nessie_reference_guard_owner;
GRANT INSERT,DELETE ON public.model_subscription_vault_tombstones TO nessie_reference_guard_owner;
CREATE POLICY original_subscription_mint_select ON public.model_subscription_vault_tombstones FOR SELECT
 TO nessie_reference_guard_owner USING(isolation_state='active');
CREATE POLICY original_subscription_mint_insert ON public.model_subscription_vault_tombstones FOR INSERT
 TO nessie_reference_guard_owner WITH CHECK(isolation_state='active');
CREATE POLICY original_subscription_mint_delete ON public.model_subscription_vault_tombstones FOR DELETE
 TO nessie_reference_guard_owner USING(isolation_state='active');

CREATE FUNCTION security.subscription_original_mint_scope() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $scope$
DECLARE s jsonb:=security.verified_scope(); binding jsonb;
BEGIN
 IF s IS NULL OR s->>'authorityKind'<>'human_session' OR s->>'principalKind'<>'user'
  OR (s->>'expiresAt')::bigint<=extract(epoch FROM clock_timestamp())*1000 THEN
  RAISE EXCEPTION 'Original human mint source required' USING ERRCODE='42501'; END IF;
 binding:=security.session_source_metadata(s);
 IF binding IS NULL OR (binding->>'expires_at')::timestamptz<=clock_timestamp() THEN
  RAISE EXCEPTION 'Original human mint binding expired' USING ERRCODE='42501'; END IF;
 RETURN s;
END $scope$;

CREATE OR REPLACE FUNCTION security.subscription_credential_origin_visible(target_id uuid,target_subscription uuid,target_name text)
RETURNS boolean LANGUAGE sql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $origin$
 WITH original AS (SELECT security.verified_scope() s)
 SELECT COALESCE(EXISTS(SELECT 1 FROM security.subscription_credential_origins o CROSS JOIN original
  WHERE o.credential_id=target_id AND o.subscription_id=target_subscription AND o.vault_secret_name=target_name
   AND o.reservation_state='published' AND s->>'principalKind'='user' AND o.user_id::text=s->>'principalId'
   AND o.organization_id::text=s->>'organizationId' AND o.team_id::text=s->>'teamId'),false)
$origin$;

CREATE OR REPLACE FUNCTION security.capture_subscription_credential_origin() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $capture$
DECLARE s jsonb; o security.subscription_credential_origins;
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF TG_OP='UPDATE' THEN
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.subscription_id IS DISTINCT FROM OLD.subscription_id
   OR NEW.vault_secret_name IS DISTINCT FROM OLD.vault_secret_name OR NEW.vault_reference IS DISTINCT FROM OLD.vault_reference THEN
   RAISE EXCEPTION 'Original credential placement is immutable' USING ERRCODE='23514'; END IF;
  RETURN NEW;
 END IF;
 s:=security.subscription_original_mint_scope();
 SELECT * INTO o FROM security.subscription_credential_origins WHERE credential_id=NEW.id;
 IF o.credential_id IS NULL OR o.reservation_id IS NULL OR o.reservation_state<>'published'
  OR o.effect_backend_pid IS DISTINCT FROM pg_backend_pid() OR o.effect_full_xid IS DISTINCT FROM pg_current_xact_id()::text
  OR o.subscription_id IS DISTINCT FROM NEW.subscription_id OR o.organization_id IS DISTINCT FROM NEW.organization_id
  OR o.team_id IS DISTINCT FROM NEW.team_id OR o.user_id::text IS DISTINCT FROM s->>'principalId'
  OR o.organization_id::text IS DISTINCT FROM s->>'organizationId' OR o.team_id::text IS DISTINCT FROM s->>'teamId'
  OR o.authority_kind IS DISTINCT FROM s->>'authorityKind' OR o.authority_ref IS DISTINCT FROM s->>'authorityRef'
  OR o.authority_fence IS DISTINCT FROM s->>'authorityFence' OR o.subject_version::text IS DISTINCT FROM s->>'subjectVersion'
  OR o.reservation_expires_at<=clock_timestamp() OR NEW.vault_secret_name IS DISTINCT FROM o.vault_secret_name
  OR NEW.vault_reference IS DISTINCT FROM 'vault://model-subscriptions/'||o.vault_secret_name THEN
  RAISE EXCEPTION 'Reserved original credential publication required' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $capture$;

CREATE OR REPLACE FUNCTION security.capture_subscription_retirement_source() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $retirement$
DECLARE s jsonb; pointer record; o security.subscription_credential_origins;
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN
  IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
 END IF;
 IF TG_OP='DELETE' THEN
  IF OLD.deleted_at IS NULL THEN
   SELECT * INTO o FROM security.subscription_credential_origins WHERE credential_id=OLD.credential_id;
   IF OLD.mint_reservation_id IS NULL OR o.reservation_id IS DISTINCT FROM OLD.mint_reservation_id
    OR o.mint_tombstone_id IS DISTINCT FROM OLD.id OR o.reservation_state<>'published'
    OR o.effect_backend_pid IS DISTINCT FROM pg_backend_pid() OR o.effect_full_xid IS DISTINCT FROM pg_current_xact_id()::text THEN
    RAISE EXCEPTION 'Pending original erasure journal cannot be discarded' USING ERRCODE='42501'; END IF;
  END IF;
  RETURN OLD;
 END IF;
 IF TG_OP='UPDATE' THEN
  IF NEW.subscription_id IS DISTINCT FROM OLD.subscription_id OR NEW.credential_id IS DISTINCT FROM OLD.credential_id
   OR NEW.user_id IS DISTINCT FROM OLD.user_id OR NEW.vault_secret_name IS DISTINCT FROM OLD.vault_secret_name
   OR NEW.retirement_captured IS DISTINCT FROM OLD.retirement_captured
   OR NEW.mint_reservation_id IS DISTINCT FROM OLD.mint_reservation_id THEN
   RAISE EXCEPTION 'Original retirement source is immutable' USING ERRCODE='23514'; END IF;
  IF (NEW.last_erased_at IS DISTINCT FROM OLD.last_erased_at OR NEW.next_erasure_at IS DISTINCT FROM OLD.next_erasure_at
   OR NEW.deleted_at IS DISTINCT FROM OLD.deleted_at OR NEW.attempts IS DISTINCT FROM OLD.attempts)
   AND NOT pg_has_role(session_user,'nessie_dispatch_control','MEMBER') THEN
   RAISE EXCEPTION 'Erasure bookkeeping requires its original mechanical receipt' USING ERRCODE='42501'; END IF;
  RETURN NEW;
 END IF;
 s:=security.subscription_original_mint_scope();
 PERFORM pg_advisory_xact_lock(hashtextextended('nessie.parent.metadata.v1:'||
  NEW.organization_id::text||':'||NEW.team_id::text,2300));
 IF NEW.mint_reservation_id IS NOT NULL THEN
  SELECT * INTO o FROM security.subscription_credential_origins WHERE reservation_id=NEW.mint_reservation_id;
  IF o.credential_id IS NULL OR o.reservation_state<>'reserved' OR o.mint_tombstone_id IS DISTINCT FROM NEW.id
   OR o.credential_id IS DISTINCT FROM NEW.credential_id OR o.subscription_id IS DISTINCT FROM NEW.subscription_id
   OR o.organization_id IS DISTINCT FROM NEW.organization_id OR o.team_id IS DISTINCT FROM NEW.team_id
   OR o.user_id IS DISTINCT FROM NEW.user_id OR o.vault_secret_name IS DISTINCT FROM NEW.vault_secret_name
   OR o.effect_backend_pid IS DISTINCT FROM pg_backend_pid() OR o.effect_full_xid IS DISTINCT FROM pg_current_xact_id()::text
   OR o.user_id::text IS DISTINCT FROM s->>'principalId' OR o.authority_ref IS DISTINCT FROM s->>'authorityRef'
   OR o.authority_fence IS DISTINCT FROM s->>'authorityFence' OR o.subject_version::text IS DISTINCT FROM s->>'subjectVersion' THEN
   RAISE EXCEPTION 'Original mint journal refused' USING ERRCODE='23514'; END IF;
  NEW.retirement_captured:=true; RETURN NEW;
 END IF;
 SELECT c.id,c.subscription_id,c.vault_secret_name,t.user_id INTO pointer FROM public.model_subscription_credentials c
  JOIN public.model_subscriptions t ON t.id=c.subscription_id AND t.organization_id=c.organization_id AND t.team_id=c.team_id
  JOIN security.subscription_credential_origins origin ON origin.credential_id=c.id AND origin.subscription_id=c.subscription_id
   AND origin.organization_id=c.organization_id AND origin.team_id=c.team_id AND origin.user_id=t.user_id
   AND origin.vault_secret_name=c.vault_secret_name AND origin.reservation_state='published'
  WHERE c.id=NEW.credential_id AND c.subscription_id=NEW.subscription_id AND c.organization_id=NEW.organization_id
   AND c.team_id=NEW.team_id AND c.isolation_state='active' AND t.isolation_state='active';
 IF pointer.id IS NULL OR pointer.user_id IS DISTINCT FROM NEW.user_id OR NEW.user_id::text IS DISTINCT FROM s->>'principalId'
  OR NEW.organization_id::text IS DISTINCT FROM s->>'organizationId' OR NEW.team_id::text IS DISTINCT FROM s->>'teamId'
  OR pointer.vault_secret_name IS DISTINCT FROM NEW.vault_secret_name THEN
  RAISE EXCEPTION 'Original retirement source refused' USING ERRCODE='23514'; END IF;
 NEW.retirement_captured:=true; RETURN NEW;
END $retirement$;
DROP TRIGGER isolation_020_subscription_retirement_source ON public.model_subscription_vault_tombstones;
CREATE TRIGGER isolation_020_subscription_retirement_source BEFORE INSERT OR UPDATE OR DELETE
 ON public.model_subscription_vault_tombstones FOR EACH ROW EXECUTE FUNCTION security.capture_subscription_retirement_source();

CREATE FUNCTION security.retire_deleted_subscription_credential() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $deleted$
BEGIN
 IF NOT pg_has_role(session_user,'nessie_data_owner','MEMBER') AND NOT EXISTS(
  SELECT 1 FROM public.model_subscription_vault_tombstones t WHERE t.credential_id=OLD.id
   AND t.subscription_id=OLD.subscription_id AND t.organization_id=OLD.organization_id AND t.team_id=OLD.team_id
   AND t.vault_secret_name=OLD.vault_secret_name AND t.retirement_captured AND t.deleted_at IS NULL
   AND t.mint_reservation_id IS NULL AND t.isolation_state='active') THEN
  RAISE EXCEPTION 'Original pointer removal requires its captured erasure journal' USING ERRCODE='42501'; END IF;
 UPDATE security.subscription_credential_origins SET reservation_state='retired',retired_at=clock_timestamp()
  WHERE credential_id=OLD.id AND subscription_id=OLD.subscription_id AND organization_id=OLD.organization_id
   AND team_id=OLD.team_id AND vault_secret_name=OLD.vault_secret_name AND reservation_state='published';
 RETURN OLD;
END $deleted$;
CREATE TRIGGER isolation_090_subscription_credential_retired AFTER DELETE ON public.model_subscription_credentials
 FOR EACH ROW EXECUTE FUNCTION security.retire_deleted_subscription_credential();
