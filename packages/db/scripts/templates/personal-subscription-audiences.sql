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
