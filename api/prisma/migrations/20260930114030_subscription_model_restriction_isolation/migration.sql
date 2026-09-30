-- Logical core38 follows the real114000 producer, never precedes its table.
ALTER TABLE public.model_subscription_model_restrictions ADD COLUMN organization_id uuid,
 ADD COLUMN team_id uuid, ADD COLUMN isolation_state text NOT NULL DEFAULT 'sealed';
ALTER TABLE public.model_subscription_model_restrictions ADD CONSTRAINT iso38_restriction_owner
 CHECK(isolation_state IN ('active','sealed','quarantined') AND
  (isolation_state<>'active' OR (organization_id IS NOT NULL AND team_id IS NOT NULL)));

-- Historical placement uses only the actual proved private parent/current
-- epoch/live origin. A provider model name never supplies local lineage.
UPDATE public.model_subscription_model_restrictions r SET organization_id=s.organization_id,
 team_id=s.team_id,isolation_state='active' FROM public.model_subscriptions s
 WHERE s.id=r.subscription_id AND s.credential_epoch=r.epoch AND s.status='active' AND s.isolation_state='active'
  AND EXISTS(SELECT 1 FROM public.teams t WHERE t.id=s.team_id AND t.organization_id=s.organization_id AND NOT t.system_managed)
  AND EXISTS(SELECT 1 FROM public.model_subscription_credentials c JOIN security.subscription_credential_origins o
   ON o.credential_id=c.id AND o.subscription_id=c.subscription_id AND o.organization_id=c.organization_id
    AND o.team_id=c.team_id AND o.vault_secret_name=c.vault_secret_name AND o.user_id=s.user_id
   WHERE c.subscription_id=s.id AND c.organization_id=s.organization_id AND c.team_id=s.team_id
    AND c.isolation_state='active' AND o.reservation_state='published');
INSERT INTO security.migration_receipts(object_kind,object_id,evidence)
 SELECT 'subscription_model_restriction_original_parent',r.subscription_id::text||':'||r.epoch::text||':'||
  encode(public.digest(r.model,'sha256'),'hex'),jsonb_build_object('subscriptionId',r.subscription_id,
   'epoch',r.epoch,'model',r.model,'organizationId',r.organization_id,'teamId',r.team_id,
   'reason','ACTUAL_PRIVATE_SUBSCRIPTION_CURRENT_EPOCH_PUBLISHED_ORIGIN')
 FROM public.model_subscription_model_restrictions r WHERE r.isolation_state='active';
UPDATE public.model_subscription_model_restrictions SET isolation_state='quarantined' WHERE isolation_state='sealed';
INSERT INTO security.quarantine_entries(table_name,row_locator,reason_code)
 SELECT 'model_subscription_model_restrictions',jsonb_build_object('subscriptionId',subscription_id,'epoch',epoch,'model',model),
  'SUBSCRIPTION_MODEL_PARENT_OR_EPOCH_UNPROVEN' FROM public.model_subscription_model_restrictions
 WHERE isolation_state='quarantined';

ALTER TABLE public.model_subscription_model_restrictions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.model_subscription_model_restrictions FORCE ROW LEVEL SECURITY;
ALTER TABLE public.model_subscription_model_restrictions OWNER TO nessie_data_owner;
REVOKE ALL ON public.model_subscription_model_restrictions FROM PUBLIC;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.model_subscription_model_restrictions TO nessie_runtime;
INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,model_name,model_class,org_column,team_column)
 VALUES('public','model_subscription_model_restrictions','table','ModelSubscriptionModelRestriction','T','organization_id','team_id');
GRANT SELECT(id,organization_id,team_id,isolation_state,user_id,credential_epoch,status) ON public.model_subscriptions
 TO nessie_reference_guard_owner;
GRANT SELECT(subscription_id,epoch,model,organization_id,team_id,isolation_state)
 ON public.model_subscription_model_restrictions TO nessie_reference_guard_owner;
CREATE POLICY original_restriction_metadata ON public.model_subscription_model_restrictions FOR SELECT
 TO nessie_reference_guard_owner USING(true);

CREATE FUNCTION security.subscription_model_restriction_visible(subscription uuid,org uuid,team uuid,epoch integer)
RETURNS boolean LANGUAGE sql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $visible$
 WITH original AS (SELECT security.verified_scope() s)
 SELECT COALESCE(EXISTS(SELECT 1 FROM public.model_subscriptions t CROSS JOIN original
  WHERE s->>'principalKind'='user' AND s->>'principalId'=t.user_id::text
   AND s->>'organizationId'=org::text AND s->>'teamId'=team::text
   AND (s->>'expiresAt')::bigint>extract(epoch FROM clock_timestamp())*1000
   AND t.id=subscription AND t.organization_id=org AND t.team_id=team AND t.isolation_state='active'
   AND t.status='active' AND t.credential_epoch=epoch AND EXISTS(
    SELECT 1 FROM public.model_subscription_credentials c WHERE c.subscription_id=t.id
     AND c.organization_id=t.organization_id AND c.team_id=t.team_id AND c.isolation_state='active'
     AND security.subscription_credential_origin_visible(c.id,c.subscription_id,c.vault_secret_name))),false)
$visible$;
ALTER FUNCTION security.subscription_model_restriction_visible(uuid,uuid,uuid,integer) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.subscription_model_restriction_visible(uuid,uuid,uuid,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.subscription_model_restriction_visible(uuid,uuid,uuid,integer) TO nessie_runtime;
CREATE POLICY original_subscription_generation ON public.model_subscription_model_restrictions TO nessie_runtime
 USING(isolation_state='active' AND security.subscription_model_restriction_visible(subscription_id,organization_id,team_id,epoch)
  AND security.scope_row_permitted('model_subscription_model_restrictions',to_jsonb(model_subscription_model_restrictions),'select'))
 WITH CHECK(isolation_state='active' AND security.subscription_model_restriction_visible(subscription_id,organization_id,team_id,epoch)
  AND security.scope_row_permitted('model_subscription_model_restrictions',to_jsonb(model_subscription_model_restrictions),'insert'));

CREATE FUNCTION security.enforce_subscription_model_restriction_parent() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $parent$
DECLARE r record;
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 SELECT subscription_id,epoch,organization_id,team_id,isolation_state INTO r
  FROM public.model_subscription_model_restrictions WHERE subscription_id=NEW.subscription_id AND epoch=NEW.epoch AND model=NEW.model;
 IF r.subscription_id IS NULL OR r.isolation_state<>'active' THEN RETURN NEW; END IF;
 IF NOT security.subscription_model_restriction_visible(r.subscription_id,r.organization_id,r.team_id,r.epoch) THEN
  RAISE EXCEPTION 'Original private subscription generation required' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $parent$;
ALTER FUNCTION security.enforce_subscription_model_restriction_parent() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_subscription_model_restriction_parent() FROM PUBLIC;
CREATE TRIGGER isolation_000_owner BEFORE INSERT OR UPDATE ON public.model_subscription_model_restrictions
 FOR EACH ROW EXECUTE FUNCTION security.guard_content_owner('organization_id','team_id','');
CREATE TRIGGER isolation_030_stable_identity BEFORE UPDATE ON public.model_subscription_model_restrictions
 FOR EACH ROW EXECUTE FUNCTION security.guard_stable_primary_key('subscription_id,epoch,model');
CREATE TRIGGER isolation_090_parent_serial BEFORE INSERT OR UPDATE OR DELETE ON public.model_subscription_model_restrictions
 FOR EACH ROW EXECUTE FUNCTION security.serialize_parent_metadata('subscription_id,epoch,model,organization_id,team_id,isolation_state');
CREATE CONSTRAINT TRIGGER isolation_110_references AFTER INSERT OR UPDATE ON public.model_subscription_model_restrictions
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_subscription_model_restriction_parent();
CREATE INDEX iso38_subscription_model_restriction_owner ON public.model_subscription_model_restrictions(organization_id,team_id)
 WHERE isolation_state='active';

-- The broad legacy FK cannot cascade through a quarantined history row.
ALTER TABLE public.model_subscription_model_restrictions DROP CONSTRAINT model_subscription_model_restrictions_subscription_id_fkey;
ALTER TABLE public.model_subscription_model_restrictions ADD CONSTRAINT model_subscription_model_restrictions_subscription_id_fkey
 FOREIGN KEY(subscription_id) REFERENCES public.model_subscriptions(id) ON DELETE NO ACTION ON UPDATE NO ACTION
 DEFERRABLE INITIALLY DEFERRED NOT VALID;
ALTER TABLE public.model_subscription_model_restrictions ADD CONSTRAINT iso38_original_subscription_tuple
 FOREIGN KEY(subscription_id,organization_id,team_id,isolation_state)
 REFERENCES public.model_subscriptions(id,organization_id,team_id,isolation_state) ON DELETE CASCADE ON UPDATE NO ACTION
 DEFERRABLE INITIALLY DEFERRED NOT VALID;
ALTER TABLE public.model_subscription_model_restrictions ADD CONSTRAINT iso38_original_real_team
 FOREIGN KEY(team_id,organization_id) REFERENCES public.teams(id,organization_id)
 ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;

INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,signature,definition_digest,privilege_digest) SELECT 'security',p.proname,'function',p.proargtypes::text,security.function_contract_digest(p.oid),encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex') FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security' AND p.proname IN ('subscription_model_restriction_visible','enforce_subscription_model_restriction_parent');
SELECT security.record_table_contracts('public',ARRAY['model_subscription_model_restrictions','model_subscriptions']);
