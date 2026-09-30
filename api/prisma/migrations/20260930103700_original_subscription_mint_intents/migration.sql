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

CREATE FUNCTION security.reserve_model_subscription_credential_mint(input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $reserve$
DECLARE s jsonb:=security.subscription_original_mint_scope(); subscription record; prior record;
 reservation uuid:=gen_random_uuid(); credential uuid:=gen_random_uuid(); tombstone uuid:=gen_random_uuid();
 name text; deadline timestamptz;
BEGIN
 IF jsonb_typeof(input)<>'object' OR NOT input ?& ARRAY['subscriptionId','expectedEpoch']
  OR input-ARRAY['subscriptionId','expectedEpoch']<>'{}'::jsonb OR jsonb_typeof(input->'expectedEpoch')<>'number'
  OR (input->>'expectedEpoch') !~ '^[0-9]+$' OR (input->>'expectedEpoch')::bigint NOT BETWEEN 0 AND 2147483646 THEN
  RAISE EXCEPTION 'Closed original mint input required' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('nessie.parent.metadata.v1:'||
  (s->>'organizationId')||':'||(s->>'teamId'),2300));
 PERFORM pg_advisory_xact_lock(hashtext('nessie:model-subscription:'||(input->>'subscriptionId')));
 s:=security.subscription_original_mint_scope();
 SELECT t.id,t.organization_id,t.team_id,t.user_id,t.credential_epoch INTO subscription FROM public.model_subscriptions t
  WHERE t.id=(input->>'subscriptionId')::uuid AND t.organization_id=(s->>'organizationId')::uuid
   AND t.team_id=(s->>'teamId')::uuid AND t.user_id::text=s->>'principalId' AND t.isolation_state='active' FOR UPDATE;
 IF subscription.id IS NULL OR subscription.credential_epoch<>(input->>'expectedEpoch')::integer THEN
  RAISE EXCEPTION 'Original subscription generation refused' USING ERRCODE='42501'; END IF;
 -- Immutable pointer writes already take this original Team metadata lock;
 -- no extra credential UPDATE grant is needed to acquire a row lock here.
 SELECT c.id,c.vault_secret_name,c.vault_reference INTO prior FROM public.model_subscription_credentials c
  WHERE c.subscription_id=subscription.id AND c.organization_id=subscription.organization_id
   AND c.team_id=subscription.team_id AND c.isolation_state='active';
 IF prior.id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM security.subscription_credential_origins o
  WHERE o.credential_id=prior.id AND o.subscription_id=subscription.id AND o.organization_id=subscription.organization_id
   AND o.team_id=subscription.team_id AND o.user_id=subscription.user_id AND o.vault_secret_name=prior.vault_secret_name
   AND prior.vault_reference='vault://model-subscriptions/'||o.vault_secret_name AND o.reservation_state='published') THEN
  RAISE EXCEPTION 'Original prior pointer is unproven' USING ERRCODE='42501'; END IF;
 name:='model-subscription-'||subscription.id::text||'-'||credential::text;
 deadline:=clock_timestamp()+interval '5 minutes';
 INSERT INTO security.subscription_credential_origins(credential_id,subscription_id,organization_id,team_id,user_id,
  vault_secret_name,authority_kind,authority_ref,authority_fence,subject_version,reservation_id,reservation_state,
  reservation_expires_at,expected_epoch,prior_credential_id,prior_vault_secret_name,prior_vault_reference,
  mint_tombstone_id,effect_backend_pid,effect_full_xid)
 VALUES(credential,subscription.id,subscription.organization_id,subscription.team_id,subscription.user_id,name,
  s->>'authorityKind',s->>'authorityRef',s->>'authorityFence',(s->>'subjectVersion')::bigint,reservation,'reserved',
  deadline,subscription.credential_epoch,prior.id,prior.vault_secret_name,prior.vault_reference,
  tombstone,pg_backend_pid(),pg_current_xact_id()::text);
 INSERT INTO public.model_subscription_vault_tombstones(id,organization_id,team_id,isolation_state,user_id,
  subscription_id,credential_id,vault_secret_name,mint_reservation_id,updated_at)
 VALUES(tombstone,subscription.organization_id,subscription.team_id,'active',subscription.user_id,
  subscription.id,credential,name,reservation,statement_timestamp());
 PERFORM security.subscription_original_mint_scope();
 RETURN jsonb_build_object('reservationId',reservation,'credentialId',credential,'vaultSecretName',name,
  'vaultReference','vault://model-subscriptions/'||name,'reservationExpiresAt',deadline);
END $reserve$;

CREATE FUNCTION security.publish_model_subscription_credential_mint(input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $publish$
DECLARE s jsonb:=security.subscription_original_mint_scope(); o security.subscription_credential_origins;
 subscription record; prior record; expiry timestamp;
BEGIN
 IF jsonb_typeof(input)<>'object' OR NOT input ?& ARRAY['reservationId','expiresAt']
  OR input-ARRAY['reservationId','expiresAt']<>'{}'::jsonb
  OR jsonb_typeof(input->'expiresAt') NOT IN ('string','null') THEN
  RAISE EXCEPTION 'Closed original publication input required' USING ERRCODE='42501'; END IF;
 expiry:=(input->>'expiresAt')::timestamptz AT TIME ZONE 'UTC';
 SELECT * INTO o FROM security.subscription_credential_origins WHERE reservation_id=(input->>'reservationId')::uuid;
 IF o.credential_id IS NULL OR o.organization_id::text IS DISTINCT FROM s->>'organizationId'
  OR o.team_id::text IS DISTINCT FROM s->>'teamId' OR o.user_id::text IS DISTINCT FROM s->>'principalId' THEN
  RAISE EXCEPTION 'Original mint reservation refused' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('nessie.parent.metadata.v1:'||
  o.organization_id::text||':'||o.team_id::text,2300));
 PERFORM pg_advisory_xact_lock(hashtext('nessie:model-subscription:'||o.subscription_id::text));
 SELECT * INTO o FROM security.subscription_credential_origins WHERE reservation_id=(input->>'reservationId')::uuid FOR UPDATE;
 s:=security.subscription_original_mint_scope();
 IF o.reservation_state<>'reserved' OR o.reservation_expires_at<=clock_timestamp()
  OR o.authority_kind IS DISTINCT FROM s->>'authorityKind' OR o.authority_ref IS DISTINCT FROM s->>'authorityRef'
  OR o.authority_fence IS DISTINCT FROM s->>'authorityFence' OR o.subject_version::text IS DISTINCT FROM s->>'subjectVersion'
  OR o.organization_id::text IS DISTINCT FROM s->>'organizationId' OR o.team_id::text IS DISTINCT FROM s->>'teamId'
  OR o.user_id::text IS DISTINCT FROM s->>'principalId' THEN
  RAISE EXCEPTION 'Original mint intent expired or changed' USING ERRCODE='42501'; END IF;
 SELECT t.id,t.credential_epoch INTO subscription FROM public.model_subscriptions t
  WHERE t.id=o.subscription_id AND t.organization_id=o.organization_id AND t.team_id=o.team_id
   AND t.user_id=o.user_id AND t.isolation_state='active' FOR UPDATE;
 SELECT c.id,c.vault_secret_name,c.vault_reference INTO prior FROM public.model_subscription_credentials c
  WHERE c.subscription_id=o.subscription_id AND c.organization_id=o.organization_id AND c.team_id=o.team_id
   AND c.isolation_state='active';
 IF subscription.id IS NULL OR subscription.credential_epoch IS DISTINCT FROM o.expected_epoch
  OR prior.id IS DISTINCT FROM o.prior_credential_id OR prior.vault_secret_name IS DISTINCT FROM o.prior_vault_secret_name
  OR prior.vault_reference IS DISTINCT FROM o.prior_vault_reference OR NOT EXISTS(
   SELECT 1 FROM public.model_subscription_vault_tombstones t WHERE t.id=o.mint_tombstone_id
    AND t.mint_reservation_id=o.reservation_id AND t.credential_id=o.credential_id AND t.subscription_id=o.subscription_id
    AND t.organization_id=o.organization_id AND t.team_id=o.team_id AND t.user_id=o.user_id
    AND t.vault_secret_name=o.vault_secret_name AND t.retirement_captured AND t.deleted_at IS NULL
    AND t.isolation_state='active') THEN
  RAISE EXCEPTION 'Original mint source no longer matches' USING ERRCODE='42501'; END IF;
 IF prior.id IS NOT NULL THEN
  INSERT INTO public.model_subscription_vault_tombstones(id,organization_id,team_id,isolation_state,user_id,
   subscription_id,credential_id,vault_secret_name,updated_at)
  VALUES(gen_random_uuid(),o.organization_id,o.team_id,'active',o.user_id,o.subscription_id,prior.id,prior.vault_secret_name,statement_timestamp());
  DELETE FROM public.model_subscription_credentials WHERE id=prior.id AND subscription_id=o.subscription_id
   AND organization_id=o.organization_id AND team_id=o.team_id AND vault_secret_name=prior.vault_secret_name;
  IF NOT FOUND THEN RAISE EXCEPTION 'Original prior pointer changed' USING ERRCODE='42501'; END IF;
 END IF;
 -- Only this fixed original publication transaction can insert the reserved pointer
 -- and remove its still-pending mint journal. The permanent address row remains.
 UPDATE security.subscription_credential_origins SET reservation_state='published',
  effect_backend_pid=pg_backend_pid(),effect_full_xid=pg_current_xact_id()::text WHERE credential_id=o.credential_id;
 INSERT INTO public.model_subscription_credentials(id,subscription_id,organization_id,team_id,isolation_state,
  vault_secret_name,vault_reference,expires_at,updated_at)
 VALUES(o.credential_id,o.subscription_id,o.organization_id,o.team_id,'active',o.vault_secret_name,
  'vault://model-subscriptions/'||o.vault_secret_name,expiry,statement_timestamp());
 DELETE FROM public.model_subscription_vault_tombstones WHERE id=o.mint_tombstone_id AND mint_reservation_id=o.reservation_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'Original mint journal changed' USING ERRCODE='42501'; END IF;
 UPDATE public.model_subscriptions SET credential_epoch=credential_epoch+1,updated_at=statement_timestamp()
  WHERE id=o.subscription_id AND organization_id=o.organization_id AND team_id=o.team_id AND user_id=o.user_id
   AND credential_epoch=o.expected_epoch AND isolation_state='active';
 IF NOT FOUND THEN RAISE EXCEPTION 'Original publication epoch changed' USING ERRCODE='42501'; END IF;
 PERFORM security.subscription_original_mint_scope();
 IF o.reservation_expires_at<=clock_timestamp() THEN
  RAISE EXCEPTION 'Original mint intent expired' USING ERRCODE='42501'; END IF;
 RETURN jsonb_build_object('subscriptionId',o.subscription_id,'credentialId',o.credential_id,
  'credentialEpoch',o.expected_epoch+1,'vaultSecretName',o.vault_secret_name,
  'vaultReference','vault://model-subscriptions/'||o.vault_secret_name,'expiresAt',expiry AT TIME ZONE 'UTC');
END $publish$;

-- Discovery exposes only eligibility. A minted address is not erasable until
-- the same subscription lock has irreversibly retired its original reservation.
CREATE FUNCTION security.subscription_mint_erasure_due(credential uuid,reservation uuid) RETURNS boolean
LANGUAGE sql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $due$
 SELECT COALESCE(EXISTS(SELECT 1 FROM security.subscription_credential_origins o
  WHERE o.credential_id=credential AND o.reservation_id=reservation
   AND (o.reservation_state='retired' OR (o.reservation_state='reserved' AND o.reservation_expires_at<=clock_timestamp()))),false)
$due$;


ALTER FUNCTION security.subscription_original_mint_scope() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.subscription_original_mint_scope() FROM PUBLIC;
ALTER FUNCTION security.reserve_model_subscription_credential_mint(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.reserve_model_subscription_credential_mint(jsonb) FROM PUBLIC;
ALTER FUNCTION security.publish_model_subscription_credential_mint(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.publish_model_subscription_credential_mint(jsonb) FROM PUBLIC;
ALTER FUNCTION security.retire_deleted_subscription_credential() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.retire_deleted_subscription_credential() FROM PUBLIC;
ALTER FUNCTION security.subscription_mint_erasure_due(uuid,uuid) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.subscription_mint_erasure_due(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.reserve_model_subscription_credential_mint(jsonb) TO nessie_runtime;
GRANT EXECUTE ON FUNCTION security.publish_model_subscription_credential_mint(jsonb) TO nessie_runtime;
GRANT EXECUTE ON FUNCTION security.subscription_mint_erasure_due(uuid,uuid) TO nessie_dispatch_broker_owner;
INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,signature,definition_digest,privilege_digest) SELECT 'security',p.proname,'function',p.proargtypes::text,security.function_contract_digest(p.oid),encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex') FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security' AND p.proname IN ('subscription_original_mint_scope','reserve_model_subscription_credential_mint','publish_model_subscription_credential_mint','retire_deleted_subscription_credential','subscription_mint_erasure_due');
UPDATE security.protected_catalogue r SET definition_digest=security.function_contract_digest(p.oid),privilege_digest=encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex') FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security' AND p.proname IN ('subscription_credential_origin_visible','capture_subscription_credential_origin','capture_subscription_retirement_source','require_team_scope') AND r.schema_name=n.nspname AND r.object_name=p.proname AND r.object_kind='function' AND r.signature=p.proargtypes::text;
SELECT security.record_table_contracts('security',ARRAY['subscription_credential_origins']);
SELECT security.record_table_contracts('public',ARRAY['model_subscriptions','model_subscription_credentials','model_subscription_vault_tombstones']);
