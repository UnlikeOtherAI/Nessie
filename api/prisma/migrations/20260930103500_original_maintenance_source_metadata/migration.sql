-- Core35: original subscription credentials, immutable retirement sources, and content-free maintenance metadata.
ALTER TABLE public.agent_cards ADD COLUMN maintenance_metadata_captured boolean NOT NULL DEFAULT false,
 ADD COLUMN temporary_login_grant_id uuid;
ALTER TABLE public.comms_customer_import_batches ADD COLUMN staging_present boolean NOT NULL DEFAULT false;
ALTER TABLE public.model_subscription_vault_tombstones ADD COLUMN subscription_id uuid, ADD COLUMN credential_id uuid,
 ADD COLUMN retirement_captured boolean NOT NULL DEFAULT false;
INSERT INTO security.quarantine_entries(table_name,row_locator,reason_code)
 SELECT 'model_subscription_vault_tombstones',jsonb_build_object('id',id),'SUBSCRIPTION_RETIREMENT_SOURCE_UNPROVEN'
 FROM public.model_subscription_vault_tombstones WHERE isolation_state='active';
-- Presence is a scalar projection, not ownership or authority inference.
UPDATE public.comms_customer_import_batches SET staging_present=(staging_ciphertext IS NOT NULL);
CREATE FUNCTION security.capture_import_staging_presence() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,security AS $presence$
BEGIN NEW.staging_present:=NEW.staging_ciphertext IS NOT NULL; RETURN NEW; END $presence$;
REVOKE ALL ON FUNCTION security.capture_import_staging_presence() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.capture_import_staging_presence() TO nessie_runtime;
CREATE TRIGGER isolation_025_import_staging_presence BEFORE INSERT OR UPDATE ON public.comms_customer_import_batches
 FOR EACH ROW EXECUTE FUNCTION security.capture_import_staging_presence();

CREATE FUNCTION security.capture_agent_card_maintenance_metadata() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,security AS $card$
DECLARE p jsonb:=NEW.browser_login; target uuid;
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF TG_OP='UPDATE' AND NEW.browser_login IS NOT DISTINCT FROM OLD.browser_login THEN
  NEW.maintenance_metadata_captured:=OLD.maintenance_metadata_captured;
  NEW.temporary_login_grant_id:=OLD.temporary_login_grant_id;
  IF OLD.temporary_login_grant_id IS NOT NULL AND (NEW.run_id IS DISTINCT FROM OLD.run_id
   OR (NEW.wait_run_id IS NOT NULL AND NEW.wait_run_id IS DISTINCT FROM NEW.run_id)) THEN
   RAISE EXCEPTION 'Original temporary card run is immutable' USING ERRCODE='23514'; END IF;
  RETURN NEW;
 END IF;
 NEW.maintenance_metadata_captured:=true; NEW.temporary_login_grant_id:=NULL;
 IF p IS NULL OR p='null'::jsonb OR p->>'mode' IS DISTINCT FROM 'temporary' THEN RETURN NEW; END IF;
 IF jsonb_typeof(p)<>'object' OR NOT p ?& ARRAY['grantId','mode','origins','service'] OR EXISTS(
  SELECT 1 FROM jsonb_object_keys(p) k WHERE k NOT IN ('grantId','mode','origins','service'))
  OR jsonb_typeof(p->'grantId') IS DISTINCT FROM 'string' OR jsonb_typeof(p->'service') IS DISTINCT FROM 'string'
  OR length(p->>'service') NOT BETWEEN 1 AND 200 OR jsonb_typeof(p->'origins') IS DISTINCT FROM 'array' THEN
  RAISE EXCEPTION 'Closed temporary card metadata required' USING ERRCODE='23514'; END IF;
 IF jsonb_array_length(p->'origins') NOT BETWEEN 1 AND 20 OR EXISTS(
  SELECT 1 FROM jsonb_array_elements(p->'origins') v WHERE jsonb_typeof(v)<>'string') THEN
  RAISE EXCEPTION 'Closed temporary card origins required' USING ERRCODE='23514'; END IF;
 target:=(p->>'grantId')::uuid;
 IF (NEW.wait_run_id IS NOT NULL AND NEW.wait_run_id IS DISTINCT FROM NEW.run_id)
  OR NOT EXISTS(SELECT 1 FROM public.browser_personal_access_grants g
  WHERE g.id=target AND g.run_id=NEW.run_id AND g.agent_id=NEW.agent_id AND g.thread_id=NEW.thread_id
   AND g.organization_id=NEW.organization_id AND g.team_id=NEW.team_id
   AND g.isolation_state='active') THEN
  RAISE EXCEPTION 'Original temporary card grant refused' USING ERRCODE='23514'; END IF;
 NEW.temporary_login_grant_id:=target; RETURN NEW;
END $card$;
REVOKE ALL ON FUNCTION security.capture_agent_card_maintenance_metadata() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.capture_agent_card_maintenance_metadata() TO nessie_runtime;
CREATE TRIGGER isolation_025_agent_card_metadata BEFORE INSERT OR UPDATE ON public.agent_cards
 FOR EACH ROW EXECUTE FUNCTION security.capture_agent_card_maintenance_metadata();

GRANT SELECT(id,subscription_id,organization_id,team_id,isolation_state,vault_secret_name)
 ON public.model_subscription_credentials TO nessie_reference_guard_owner;
CREATE POLICY fixed_subscription_retirement_metadata ON public.model_subscription_credentials FOR SELECT
 TO nessie_reference_guard_owner USING(isolation_state='active' AND organization_id IS NOT NULL AND team_id IS NOT NULL);
CREATE FUNCTION security.capture_subscription_retirement_source() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $retirement$
DECLARE s jsonb; pointer record;
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF TG_OP='UPDATE' THEN
  IF NEW.subscription_id IS DISTINCT FROM OLD.subscription_id OR NEW.credential_id IS DISTINCT FROM OLD.credential_id
   OR NEW.user_id IS DISTINCT FROM OLD.user_id OR NEW.vault_secret_name IS DISTINCT FROM OLD.vault_secret_name
   OR NEW.retirement_captured IS DISTINCT FROM OLD.retirement_captured THEN
   RAISE EXCEPTION 'Original retirement source is immutable' USING ERRCODE='23514'; END IF;
  RETURN NEW;
 END IF;
 s:=security.verified_scope();
 PERFORM pg_advisory_xact_lock(hashtextextended('nessie.parent.metadata.v1:'||
  NEW.organization_id::text||':'||NEW.team_id::text,2300));
 SELECT c.id,c.subscription_id,c.vault_secret_name,t.user_id INTO pointer FROM public.model_subscription_credentials c
  JOIN public.model_subscriptions t ON t.id=c.subscription_id AND t.organization_id=c.organization_id AND t.team_id=c.team_id
  JOIN security.subscription_credential_origins o ON o.credential_id=c.id AND o.subscription_id=c.subscription_id
   AND o.organization_id=c.organization_id AND o.team_id=c.team_id AND o.user_id=t.user_id AND o.vault_secret_name=c.vault_secret_name
  WHERE c.id=NEW.credential_id AND c.subscription_id=NEW.subscription_id AND c.organization_id=NEW.organization_id
   AND c.team_id=NEW.team_id AND c.isolation_state='active' AND t.isolation_state='active';
 IF s IS NULL OR s->>'principalKind'<>'user' OR pointer.id IS NULL
  OR pointer.user_id IS DISTINCT FROM NEW.user_id OR NEW.user_id::text IS DISTINCT FROM s->>'principalId'
  OR NEW.organization_id::text IS DISTINCT FROM s->>'organizationId' OR NEW.team_id::text IS DISTINCT FROM s->>'teamId'
  OR pointer.vault_secret_name IS DISTINCT FROM NEW.vault_secret_name THEN
  RAISE EXCEPTION 'Original retirement source refused' USING ERRCODE='23514'; END IF;
 NEW.retirement_captured:=true; RETURN NEW;
END $retirement$;
ALTER FUNCTION security.capture_subscription_retirement_source() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.capture_subscription_retirement_source() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.capture_subscription_retirement_source() TO nessie_runtime;
CREATE TRIGGER isolation_020_subscription_retirement_source BEFORE INSERT OR UPDATE ON public.model_subscription_vault_tombstones
 FOR EACH ROW EXECUTE FUNCTION security.capture_subscription_retirement_source();

-- Credentials remain personal; an organisation management role grants nothing here.
CREATE POLICY original_personal_subscription ON public.model_subscriptions AS RESTRICTIVE FOR ALL TO nessie_runtime
 USING(security.verified_scope()->>'principalKind'='user' AND user_id::text=security.verified_scope()->>'principalId')
 WITH CHECK(security.verified_scope()->>'principalKind'='user' AND user_id::text=security.verified_scope()->>'principalId');
CREATE POLICY original_personal_subscription ON public.model_subscription_auth_states AS RESTRICTIVE FOR ALL TO nessie_runtime
 USING(security.verified_scope()->>'principalKind'='user' AND user_id::text=security.verified_scope()->>'principalId')
 WITH CHECK(security.verified_scope()->>'principalKind'='user' AND user_id::text=security.verified_scope()->>'principalId');
CREATE POLICY original_personal_subscription ON public.model_subscription_credentials AS RESTRICTIVE FOR ALL TO nessie_runtime
 USING(EXISTS(SELECT 1 FROM public.model_subscriptions s WHERE s.id=subscription_id AND s.isolation_state='active'
  AND s.organization_id=model_subscription_credentials.organization_id AND s.team_id=model_subscription_credentials.team_id))
 WITH CHECK(EXISTS(SELECT 1 FROM public.model_subscriptions s WHERE s.id=subscription_id AND s.isolation_state='active'
  AND s.organization_id=model_subscription_credentials.organization_id AND s.team_id=model_subscription_credentials.team_id));
CREATE POLICY original_personal_subscription ON public.model_subscription_vault_tombstones AS RESTRICTIVE FOR ALL TO nessie_runtime
 USING(retirement_captured AND security.verified_scope()->>'principalKind'='user'
  AND user_id::text=security.verified_scope()->>'principalId')
 WITH CHECK(retirement_captured AND security.verified_scope()->>'principalKind'='user'
  AND user_id::text=security.verified_scope()->>'principalId');

-- Historical IDs are retained after deletion so another Team cannot mint the same vault address.
CREATE TABLE security.subscription_credential_origins (
 credential_id uuid PRIMARY KEY,subscription_id uuid NOT NULL,organization_id uuid NOT NULL,team_id uuid NOT NULL,
 user_id uuid NOT NULL,vault_secret_name text NOT NULL UNIQUE,authority_kind text NOT NULL,authority_ref text NOT NULL,
 authority_fence text NOT NULL,subject_version bigint NOT NULL CHECK(subject_version>=0),created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE security.subscription_credential_origins OWNER TO nessie_data_owner;
ALTER TABLE security.subscription_credential_origins ENABLE ROW LEVEL SECURITY;
ALTER TABLE security.subscription_credential_origins FORCE ROW LEVEL SECURITY;
REVOKE ALL ON security.subscription_credential_origins FROM PUBLIC;
GRANT SELECT,INSERT ON security.subscription_credential_origins TO nessie_reference_guard_owner;
CREATE POLICY fixed_original_subscription ON security.subscription_credential_origins TO nessie_reference_guard_owner
 USING(true) WITH CHECK(true);
INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,model_class)
 VALUES('security','subscription_credential_origins','table','PRIVATE_AUTHORITY');
GRANT SELECT(id,organization_id,team_id,isolation_state,user_id,status) ON public.model_subscriptions
 TO nessie_reference_guard_owner;
CREATE POLICY fixed_subscription_owner_metadata ON public.model_subscriptions FOR SELECT TO nessie_reference_guard_owner
 USING(isolation_state='active' AND organization_id IS NOT NULL AND team_id IS NOT NULL);

CREATE FUNCTION security.subscription_credential_origin_visible(target_id uuid,target_subscription uuid,target_name text)
RETURNS boolean LANGUAGE sql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $origin$
 WITH original AS (SELECT security.verified_scope() s)
 SELECT COALESCE(EXISTS(SELECT 1 FROM security.subscription_credential_origins o CROSS JOIN original
  WHERE o.credential_id=target_id AND o.subscription_id=target_subscription AND o.vault_secret_name=target_name
   AND s->>'principalKind'='user' AND o.user_id::text=s->>'principalId'
   AND o.organization_id::text=s->>'organizationId' AND o.team_id::text=s->>'teamId'),false)
$origin$;
ALTER FUNCTION security.subscription_credential_origin_visible(uuid,uuid,text) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.subscription_credential_origin_visible(uuid,uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.subscription_credential_origin_visible(uuid,uuid,text) TO nessie_runtime;
CREATE POLICY captured_subscription_credential ON public.model_subscription_credentials AS RESTRICTIVE FOR ALL TO nessie_runtime
 USING(security.subscription_credential_origin_visible(id,subscription_id,vault_secret_name))
 WITH CHECK(security.subscription_credential_origin_visible(id,subscription_id,vault_secret_name));

CREATE FUNCTION security.capture_subscription_credential_origin() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $capture$
DECLARE s jsonb; name text; owner uuid;
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF TG_OP='UPDATE' THEN
  IF NEW.subscription_id IS DISTINCT FROM OLD.subscription_id OR NEW.vault_secret_name IS DISTINCT FROM OLD.vault_secret_name
   OR NEW.vault_reference IS DISTINCT FROM OLD.vault_reference THEN
   RAISE EXCEPTION 'Original credential placement is immutable' USING ERRCODE='23514'; END IF;
  RETURN NEW;
 END IF;
 s:=security.verified_scope(); name:='model-subscription-'||NEW.subscription_id::text||'-'||NEW.id::text;
 SELECT t.user_id INTO owner FROM public.model_subscriptions t WHERE t.id=NEW.subscription_id AND t.isolation_state='active'
  AND t.organization_id=NEW.organization_id AND t.team_id=NEW.team_id;
 IF s IS NULL OR s->>'principalKind'<>'user' OR owner::text IS DISTINCT FROM s->>'principalId'
  OR NEW.organization_id::text IS DISTINCT FROM s->>'organizationId' OR NEW.team_id::text IS DISTINCT FROM s->>'teamId'
  OR NEW.vault_secret_name IS DISTINCT FROM name OR NEW.vault_reference IS DISTINCT FROM 'vault://model-subscriptions/'||name THEN
  RAISE EXCEPTION 'Original credential mint refused' USING ERRCODE='23514'; END IF;
 INSERT INTO security.subscription_credential_origins(credential_id,subscription_id,organization_id,team_id,user_id,
  vault_secret_name,authority_kind,authority_ref,authority_fence,subject_version)
 VALUES(NEW.id,NEW.subscription_id,NEW.organization_id,NEW.team_id,owner,name,s->>'authorityKind',s->>'authorityRef',
  s->>'authorityFence',(s->>'subjectVersion')::bigint) ON CONFLICT DO NOTHING;
 IF NOT FOUND THEN RAISE EXCEPTION 'Retired credential identity refused' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $capture$;
ALTER FUNCTION security.capture_subscription_credential_origin() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.capture_subscription_credential_origin() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.capture_subscription_credential_origin() TO nessie_runtime;
CREATE TRIGGER isolation_020_subscription_credential_origin BEFORE INSERT OR UPDATE ON public.model_subscription_credentials
 FOR EACH ROW EXECUTE FUNCTION security.capture_subscription_credential_origin();
INSERT INTO security.quarantine_entries(table_name,row_locator,reason_code)
 SELECT 'model_subscription_credentials',jsonb_build_object('id',id),'SUBSCRIPTION_CREDENTIAL_ORIGIN_UNPROVEN'
 FROM public.model_subscription_credentials WHERE isolation_state='active';

INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,signature,definition_digest,privilege_digest) SELECT 'security',p.proname,'function',p.proargtypes::text,security.function_contract_digest(p.oid),encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex') FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security' AND p.proname IN ('capture_import_staging_presence','capture_agent_card_maintenance_metadata','capture_subscription_retirement_source','subscription_credential_origin_visible','capture_subscription_credential_origin');
SELECT security.record_table_contracts('public',ARRAY['agent_cards','comms_customer_import_batches','model_subscriptions','model_subscription_credentials','model_subscription_auth_states','model_subscription_vault_tombstones']);
SELECT security.record_table_contracts('security',ARRAY['subscription_credential_origins']);
