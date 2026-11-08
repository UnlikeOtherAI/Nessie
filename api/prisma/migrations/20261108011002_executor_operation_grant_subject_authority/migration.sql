-- Both per-operation and whole-suite writers use this structural guard.
-- Current UOA entitlement and product management authority are consumed by the
-- canonical service, never inferred from an audit user or a membership mirror.
BEGIN;

CREATE OR REPLACE FUNCTION assert_executor_operation_grant_tenant() RETURNS trigger AS $$
DECLARE
  machine RECORD;
  updater_subject TEXT;
BEGIN
  SELECT e.organization_id, o.external_org_id INTO machine
    FROM executors e JOIN organizations o ON o.id = e.organization_id
    WHERE e.id = NEW.executor_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'executor operation grant requires an executor';
  END IF;

  PERFORM 1 FROM agents
    WHERE id = NEW.agent_id AND organization_id = machine.organization_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'executor operation grant agent must belong to the executor organization';
  END IF;

  SELECT uoa_sub INTO updater_subject FROM users WHERE id = NEW.updated_by_user_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'executor operation grant requires an updater reference';
  END IF;
  IF machine.external_org_id IS NOT NULL THEN
    IF machine.external_org_id = '' OR machine.external_org_id ~ '[[:space:]]'
      OR updater_subject IS NULL OR updater_subject = ''
      OR updater_subject ~ '^[[:space:]]|[[:space:]]$' THEN
      RAISE EXCEPTION 'bound executor operation grant requires exact UOA references';
    END IF;
  ELSE
    IF updater_subject IS NOT NULL THEN
      RAISE EXCEPTION 'local executor operation grant requires a local updater';
    END IF;
    PERFORM 1 FROM organization_members
      WHERE organization_id = machine.organization_id AND user_id = NEW.updated_by_user_id
        AND deactivated_at IS NULL;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'executor operation grants must be changed by an active organization user';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Keep the existing trigger and foreign keys. No grant, identity, membership,
-- subject or provenance is synthesized or backfilled.
COMMIT;
