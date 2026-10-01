-- Team-isolation completion for the personal model-subscription agent grant
-- merged from main (20261001073000_personal_shared_agent_models). The grant is
-- private team content: it funds exactly one agent from exactly one personal
-- subscription inside one real Team, so it takes the standard T-class
-- treatment (canonical composite parents, owner guard, scope-pinned reads)
-- proved for tool_grants/model_subscription_model_restrictions, with one
-- sharpening: a grant is also the supplier's consent to spend their own
-- connection, so writes are bound to the genuine admitted person (the
-- restrictions' original-owner pattern), never to a body-supplied
-- supplier/subscription pair the reference guard could verify for somebody
-- else. The unique key gains team_id so one person can fund the same
-- built-in agent's private home in sibling Teams independently. Main's two
-- original foreign keys stay: they carry the cascade lifecycle for every row,
-- while the canonical tuples below bind active rows to the exact
-- team-scoped parents. No subscription is widened across Teams: rows whose
-- agent and subscription do not share one real Team are quarantined, never
-- re-homed.
ALTER TABLE public.model_subscription_agent_grants ADD COLUMN team_id uuid,
 ADD COLUMN isolation_state text NOT NULL DEFAULT 'sealed';
ALTER TABLE public.model_subscription_agent_grants ADD CONSTRAINT iso40_grant_owner
 CHECK(isolation_state IN ('active','sealed','quarantined') AND
  (isolation_state<>'active' OR (organization_id IS NOT NULL AND team_id IS NOT NULL)));

-- Historical placement uses only the actual proved private parents: the
-- original active agent and the original active personal subscription must
-- agree on one real Team. A provider/model name never supplies lineage.
UPDATE public.model_subscription_agent_grants g SET team_id=a.team_id,isolation_state='active'
 FROM public.agents a, public.model_subscriptions s
 WHERE s.id=g.subscription_id AND a.id=g.agent_id AND a.isolation_state='active' AND a.team_id IS NOT NULL
  AND a.organization_id=g.organization_id AND s.organization_id=g.organization_id
  AND s.isolation_state='active' AND s.team_id=a.team_id AND s.user_id=g.supplier_user_id
  AND EXISTS(SELECT 1 FROM public.teams t WHERE t.id=a.team_id AND t.organization_id=a.organization_id AND NOT t.system_managed);

-- One assignment per (person scope, agent) per real Team.
ALTER TABLE public.model_subscription_agent_grants
 DROP CONSTRAINT model_subscription_agent_grants_organization_id_agent_id_sc_key;
ALTER TABLE public.model_subscription_agent_grants
 ADD CONSTRAINT model_subscription_agent_grants_org_team_agent_scope_key
 UNIQUE(organization_id,team_id,agent_id,scope_user_id);
INSERT INTO security.migration_receipts(object_kind,object_id,evidence)
 SELECT 'model_subscription_agent_grant_original_parent',g.agent_id::text||':'||g.subscription_id::text||':'||
  encode(public.digest(g.model,'sha256'),'hex'),jsonb_build_object('agentId',g.agent_id,
   'subscriptionId',g.subscription_id,'supplierUserId',g.supplier_user_id,'organizationId',g.organization_id,
   'teamId',g.team_id,'reason','ACTUAL_AGENT_AND_PERSONAL_SUBSCRIPTION_SHARE_ONE_REAL_TEAM')
 FROM public.model_subscription_agent_grants g WHERE g.isolation_state='active';
UPDATE public.model_subscription_agent_grants SET isolation_state='quarantined' WHERE isolation_state='sealed';
INSERT INTO security.quarantine_entries(table_name,row_locator,reason_code)
 SELECT 'model_subscription_agent_grants',jsonb_build_object('agentId',agent_id,'subscriptionId',subscription_id,'scopeUserId',scope_user_id),
  'GRANT_AGENT_SUBSCRIPTION_TEAM_UNPROVEN' FROM public.model_subscription_agent_grants
 WHERE isolation_state='quarantined';

ALTER TABLE public.model_subscription_agent_grants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.model_subscription_agent_grants FORCE ROW LEVEL SECURITY;
ALTER TABLE public.model_subscription_agent_grants OWNER TO nessie_data_owner;
REVOKE ALL ON public.model_subscription_agent_grants FROM PUBLIC;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.model_subscription_agent_grants TO nessie_runtime;
INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,model_name,model_class,org_column,team_column)
 VALUES('public','model_subscription_agent_grants','table','ModelSubscriptionAgentGrant','T','organization_id','team_id');
GRANT SELECT(id,organization_id,team_id,isolation_state,agent_id,subscription_id,supplier_user_id,scope_user_id)
 ON public.model_subscription_agent_grants TO nessie_reference_guard_owner;
GRANT SELECT(id,organization_id,team_id,isolation_state) ON public.agents TO nessie_reference_guard_owner;
GRANT SELECT(id,organization_id,team_id,isolation_state,user_id,status) ON public.model_subscriptions TO nessie_reference_guard_owner;
GRANT SELECT(id,organization_id,system_managed) ON public.teams TO nessie_reference_guard_owner;
CREATE POLICY reference_guard_read ON public.model_subscription_agent_grants FOR SELECT
 TO nessie_reference_guard_owner USING(true);

-- Supplier consent: the admitted person must genuinely own the active
-- subscription the grant spends, inside the grant's exact Team. A guessed
-- subscription id of another team member never satisfies this, because the
-- verified transaction scope names the principal, not the request body.
CREATE FUNCTION security.model_subscription_agent_grant_consent(supplier uuid,subscription uuid,org uuid,team uuid)
RETURNS boolean LANGUAGE sql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $consent$
 WITH original AS (SELECT security.verified_scope() s)
 SELECT COALESCE(EXISTS(SELECT 1 FROM public.model_subscriptions t CROSS JOIN original
  WHERE s->>'principalKind'='user' AND s->>'principalId'=supplier::text
   AND s->>'organizationId'=org::text AND s->>'teamId'=team::text
   AND (s->>'expiresAt')::bigint>extract(epoch FROM clock_timestamp())*1000
   AND t.id=subscription AND t.organization_id=org AND t.team_id=team AND t.user_id=supplier
   AND t.isolation_state='active' AND t.status='active'),false)
$consent$;
ALTER FUNCTION security.model_subscription_agent_grant_consent(uuid,uuid,uuid,uuid) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.model_subscription_agent_grant_consent(uuid,uuid,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.model_subscription_agent_grant_consent(uuid,uuid,uuid,uuid) TO nessie_runtime;

CREATE POLICY exact_team_select ON public.model_subscription_agent_grants FOR SELECT TO nessie_runtime
 USING(isolation_state='active' AND organization_id=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND team_id=(SELECT (security.verified_scope()->>'teamId')::uuid)
  AND security.scope_row_permitted('model_subscription_agent_grants',to_jsonb(model_subscription_agent_grants),'select'));
CREATE POLICY original_supplier_insert ON public.model_subscription_agent_grants FOR INSERT TO nessie_runtime
 WITH CHECK(isolation_state='active' AND organization_id=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND team_id=(SELECT (security.verified_scope()->>'teamId')::uuid)
  AND security.model_subscription_agent_grant_consent(supplier_user_id,subscription_id,organization_id,team_id)
  AND security.scope_row_permitted('model_subscription_agent_grants',to_jsonb(model_subscription_agent_grants),'insert'));
CREATE POLICY original_supplier_update ON public.model_subscription_agent_grants FOR UPDATE TO nessie_runtime
 USING(isolation_state='active' AND organization_id=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND team_id=(SELECT (security.verified_scope()->>'teamId')::uuid)
  AND security.scope_row_permitted('model_subscription_agent_grants',to_jsonb(model_subscription_agent_grants),'update'))
 WITH CHECK(isolation_state='active' AND organization_id=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND team_id=(SELECT (security.verified_scope()->>'teamId')::uuid)
  AND security.model_subscription_agent_grant_consent(supplier_user_id,subscription_id,organization_id,team_id)
  AND security.scope_row_permitted('model_subscription_agent_grants',to_jsonb(model_subscription_agent_grants),'update'));
CREATE POLICY original_supplier_delete ON public.model_subscription_agent_grants FOR DELETE TO nessie_runtime
 USING(isolation_state='active' AND organization_id=(SELECT (security.verified_scope()->>'organizationId')::uuid)
  AND team_id=(SELECT (security.verified_scope()->>'teamId')::uuid)
  AND (security.verified_scope()->>'principalKind')='user'
  AND supplier_user_id=(SELECT (security.verified_scope()->>'principalId')::uuid)
  AND security.scope_row_permitted('model_subscription_agent_grants',to_jsonb(model_subscription_agent_grants),'delete'));

CREATE FUNCTION security.valid_model_subscription_agent_grants_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(
  (
    r->>'agent_id' IS NULL
    OR EXISTS (
      SELECT 1
      FROM public."agents" AS active_agent
      WHERE active_agent."id"::text = r->>'agent_id'
        AND active_agent.isolation_state = 'active'
        AND active_agent."organization_id"::text = r->>'organization_id'
        AND active_agent."team_id"::text = r->>'team_id'
    )
  )
  AND EXISTS (
    SELECT 1
    FROM public."model_subscriptions" AS active_subscription
    WHERE active_subscription."id"::text = r->>'subscription_id'
      AND active_subscription.isolation_state = 'active'
      AND active_subscription."organization_id"::text = r->>'organization_id'
      AND active_subscription."team_id"::text = r->>'team_id'
      AND active_subscription."user_id"::text = r->>'supplier_user_id'
  )
  AND EXISTS (
    SELECT 1
    FROM public."teams" AS real_team
    WHERE real_team."id"::text = r->>'team_id'
      AND real_team.organization_id::text = r->>'organization_id'
      AND NOT real_team.system_managed
  ),
  false
)
$references$;
ALTER FUNCTION security.valid_model_subscription_agent_grants_references(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_model_subscription_agent_grants_references(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_model_subscription_agent_grants_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.valid_model_subscription_agent_grants_references(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.enforce_model_subscription_agent_grants_references() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_model_subscription_agent_grants_references() FROM PUBLIC;

CREATE FUNCTION security.valid_model_subscription_agent_grants_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(
  (
    (
      SELECT jsonb_build_object(
        'organization_id',p."organization_id",
        'team_id',p."team_id"
      )
      FROM public."agents" p
      WHERE p."id"::text=r->>'agent_id'
        AND p.isolation_state='active'
    ) IS NOT DISTINCT FROM jsonb_build_object(
      'organization_id',r->>'organization_id',
      'team_id',r->>'team_id'
    )
  )
  AND
  (
    (
      SELECT jsonb_build_object(
        'organization_id',p."organization_id",
        'team_id',p."team_id",
        'user_id',p."user_id"
      )
      FROM public."model_subscriptions" p
      WHERE p."id"::text=r->>'subscription_id'
        AND p.isolation_state='active'
    ) IS NOT DISTINCT FROM jsonb_build_object(
      'organization_id',r->>'organization_id',
      'team_id',r->>'team_id',
      'user_id',r->>'supplier_user_id'
    )
  ),
  false
) $parents$;
ALTER FUNCTION security.valid_model_subscription_agent_grants_parents(jsonb) OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.valid_model_subscription_agent_grants_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_model_subscription_agent_grants_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id",'agent_id',x."agent_id",'subscription_id',x."subscription_id",'supplier_user_id',x."supplier_user_id") INTO current_row FROM public."model_subscription_agent_grants" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_model_subscription_agent_grants_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
ALTER FUNCTION security.enforce_model_subscription_agent_grants_parents() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.enforce_model_subscription_agent_grants_parents() FROM PUBLIC;

CREATE TRIGGER isolation_000_owner BEFORE INSERT OR UPDATE ON public.model_subscription_agent_grants
 FOR EACH ROW EXECUTE FUNCTION security.guard_content_owner('organization_id','team_id','');
CREATE TRIGGER isolation_030_stable_identity BEFORE UPDATE ON public.model_subscription_agent_grants
 FOR EACH ROW EXECUTE FUNCTION security.guard_stable_primary_key('id');
CREATE TRIGGER isolation_090_parent_serial BEFORE INSERT OR UPDATE OR DELETE ON public.model_subscription_agent_grants
 FOR EACH ROW EXECUTE FUNCTION security.serialize_parent_metadata('agent_id,id,isolation_state,organization_id,scope_user_id,subscription_id,supplier_user_id,team_id');
CREATE TRIGGER isolation_080_structural_insert_delete BEFORE INSERT OR DELETE ON public.model_subscription_agent_grants
 FOR EACH STATEMENT EXECUTE FUNCTION security.serialize_scoped_structure_statement();
CREATE TRIGGER isolation_081_structural_update BEFORE UPDATE OF "agent_id","id","isolation_state","organization_id","scope_user_id","subscription_id","supplier_user_id","team_id"
 ON public.model_subscription_agent_grants FOR EACH STATEMENT EXECUTE FUNCTION security.serialize_scoped_structure_statement();
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public.model_subscription_agent_grants
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_model_subscription_agent_grants_references();
CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public.model_subscription_agent_grants
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_model_subscription_agent_grants_parents();
-- No isolation_060/070 mechanical guards: no reviewed mechanical sweep targets
-- this table, so there is no sweep graph to serialise against.
CREATE INDEX iso_model_subscription_agent_grants_owner ON public.model_subscription_agent_grants(organization_id,team_id)
 WHERE isolation_state='active';

ALTER TABLE public.model_subscription_agent_grants ADD CONSTRAINT iso40_original_agent_tuple
 FOREIGN KEY(agent_id,organization_id,team_id,isolation_state)
 REFERENCES public.agents(id,organization_id,team_id,isolation_state) ON DELETE CASCADE ON UPDATE NO ACTION
 DEFERRABLE INITIALLY DEFERRED NOT VALID;
ALTER TABLE public.model_subscription_agent_grants ADD CONSTRAINT iso40_original_subscription_tuple
 FOREIGN KEY(subscription_id,organization_id,team_id,isolation_state)
 REFERENCES public.model_subscriptions(id,organization_id,team_id,isolation_state) ON DELETE CASCADE ON UPDATE NO ACTION
 DEFERRABLE INITIALLY DEFERRED NOT VALID;
ALTER TABLE public.model_subscription_agent_grants ADD CONSTRAINT iso40_original_real_team
 FOREIGN KEY(team_id,organization_id) REFERENCES public.teams(id,organization_id)
 ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;

INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,signature,definition_digest,privilege_digest) SELECT 'security',p.proname,'function',p.proargtypes::text,security.function_contract_digest(p.oid),encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex') FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security' AND p.proname IN ('model_subscription_agent_grant_consent','valid_model_subscription_agent_grants_references','enforce_model_subscription_agent_grants_references','valid_model_subscription_agent_grants_parents','enforce_model_subscription_agent_grants_parents');
SELECT security.record_table_contracts('public',ARRAY['model_subscription_agent_grants','agent_cards','agents','runs','model_subscriptions']);
