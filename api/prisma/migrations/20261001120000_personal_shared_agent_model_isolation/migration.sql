-- Personal shared agent-model grants are exact-Team product data. Main shipped
-- the table before the isolation cutover contract: no isolation ownership,
-- no RLS and no closed-catalogue registration. This migration supplies the
-- standard exact-Team treatment and re-attests the two catalogue entries whose
-- live definitions legitimately changed after their original registration
-- (the notification commit outbox sequence grant and the notification intent
-- effects materialization trigger), plus the grant-reference natural key the
-- composed funding surface requires.

ALTER TABLE public.model_subscription_agent_grants
  ADD COLUMN isolation_state text NOT NULL DEFAULT 'sealed',
  ADD COLUMN team_id uuid,
  ADD COLUMN data_kind text;
ALTER TABLE public.model_subscription_agent_grants ALTER COLUMN data_kind SET DEFAULT 'TEAM_MODEL_GRANT';
ALTER TABLE public.model_subscription_agent_grants
  ADD CONSTRAINT iso_model_subscription_agent_grants_kind
  CHECK (data_kind IS NULL OR data_kind IN ('TEAM_MODEL_GRANT')) NOT VALID;

-- Existing rows follow their exact owning agent, and a subscription's
-- isolation lineage must match the row that names it.
UPDATE public.model_subscription_agent_grants g
SET team_id = a.team_id, isolation_state = 'active', data_kind = 'TEAM_MODEL_GRANT'
FROM public.agents a
WHERE a.id = g.agent_id AND a.organization_id = g.organization_id;
DO $backfill$
BEGIN
  IF EXISTS (SELECT 1 FROM public.model_subscription_agent_grants WHERE isolation_state = 'sealed') THEN
    RAISE EXCEPTION 'Agent model grant without an exact owning Team' USING ERRCODE = '23514';
  END IF;
  IF EXISTS (SELECT 1 FROM public.model_subscription_agent_grants g
    JOIN public.model_subscriptions s ON s.id = g.subscription_id AND s.organization_id = g.organization_id
    WHERE s.isolation_state IS DISTINCT FROM g.isolation_state OR s.team_id IS DISTINCT FROM g.team_id) THEN
    RAISE EXCEPTION 'Agent model grant subscription lineage mismatch' USING ERRCODE = '23514';
  END IF;
END $backfill$;
ALTER TABLE public.model_subscription_agent_grants ALTER COLUMN team_id SET NOT NULL;
ALTER TABLE public.model_subscription_agent_grants
  ADD CONSTRAINT iso_model_subscription_agent_grants_team_fkey
  FOREIGN KEY (organization_id, team_id) REFERENCES public.teams (organization_id, id) NOT VALID;

REVOKE ALL ON public.model_subscription_agent_grants FROM PUBLIC;
ALTER TABLE public.model_subscription_agent_grants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.model_subscription_agent_grants FORCE ROW LEVEL SECURITY;
ALTER TABLE public.model_subscription_agent_grants OWNER TO nessie_data_owner;
INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,model_name,model_class,org_column,team_column)
  VALUES('public','model_subscription_agent_grants','table','ModelSubscriptionAgentGrant','T','organization_id','team_id');
GRANT SELECT,INSERT,UPDATE,DELETE ON public.model_subscription_agent_grants TO nessie_runtime;
CREATE POLICY exact_team_select ON public.model_subscription_agent_grants FOR SELECT TO nessie_runtime
  USING(isolation_state='active' AND organization_id=(SELECT (security.verified_scope()->>'organizationId')::uuid)
    AND team_id=(SELECT (security.verified_scope()->>'teamId')::uuid)
    AND data_kind IN ('TEAM_MODEL_GRANT')
    AND security.scope_row_permitted('model_subscription_agent_grants',to_jsonb(model_subscription_agent_grants),'select'));
CREATE POLICY exact_team_insert ON public.model_subscription_agent_grants FOR INSERT TO nessie_runtime
  WITH CHECK(isolation_state='active' AND organization_id=(SELECT (security.verified_scope()->>'organizationId')::uuid)
    AND team_id=(SELECT (security.verified_scope()->>'teamId')::uuid)
    AND data_kind IN ('TEAM_MODEL_GRANT')
    AND security.scope_row_permitted('model_subscription_agent_grants',to_jsonb(model_subscription_agent_grants),'insert'));
CREATE POLICY exact_team_update ON public.model_subscription_agent_grants FOR UPDATE TO nessie_runtime
  USING(isolation_state='active' AND organization_id=(SELECT (security.verified_scope()->>'organizationId')::uuid)
    AND team_id=(SELECT (security.verified_scope()->>'teamId')::uuid)
    AND data_kind IN ('TEAM_MODEL_GRANT')
    AND security.scope_row_permitted('model_subscription_agent_grants',to_jsonb(model_subscription_agent_grants),'update'))
  WITH CHECK(isolation_state='active' AND organization_id=(SELECT (security.verified_scope()->>'organizationId')::uuid)
    AND team_id=(SELECT (security.verified_scope()->>'teamId')::uuid)
    AND data_kind IN ('TEAM_MODEL_GRANT')
    AND security.scope_row_permitted('model_subscription_agent_grants',to_jsonb(model_subscription_agent_grants),'update'));
CREATE POLICY exact_team_delete ON public.model_subscription_agent_grants FOR DELETE TO nessie_runtime
  USING(isolation_state='active' AND organization_id=(SELECT (security.verified_scope()->>'organizationId')::uuid)
    AND team_id=(SELECT (security.verified_scope()->>'teamId')::uuid)
    AND data_kind IN ('TEAM_MODEL_GRANT')
    AND security.scope_row_permitted('model_subscription_agent_grants',to_jsonb(model_subscription_agent_grants),'delete'));
CREATE TRIGGER isolation_000_owner BEFORE INSERT OR UPDATE ON public.model_subscription_agent_grants
  FOR EACH ROW EXECUTE FUNCTION security.guard_content_owner('organization_id','team_id','TEAM_MODEL_GRANT');
CREATE INDEX iso_model_subscription_agent_grants_owner ON public.model_subscription_agent_grants
  (organization_id,team_id) WHERE isolation_state='active';

-- The (organization, id, user) grant-reference key the funding surface joins on.
CREATE UNIQUE INDEX IF NOT EXISTS model_subscriptions_organization_id_id_user_id_key
  ON public.model_subscriptions (organization_id, id, user_id) WHERE isolation_state='active';

-- Re-attest the catalogue entries whose live definitions legitimately changed
-- after their original registration.
SELECT security.record_table_contracts('public', ARRAY['model_subscriptions']);
SELECT security.record_table_contracts('public', ARRAY['realtime_events_id_seq']);
SELECT security.record_table_contracts('security', ARRAY['notification_intent_effects']);
SELECT security.record_table_contracts('public', ARRAY['model_subscription_agent_grants']);
