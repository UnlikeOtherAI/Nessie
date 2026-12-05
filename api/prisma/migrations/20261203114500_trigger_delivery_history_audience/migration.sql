BEGIN;

ALTER TABLE "agent_triggers" ADD COLUMN "visibility_changed_at" TIMESTAMPTZ(6);
ALTER TABLE "agent_trigger_deliveries" ADD COLUMN "history_audience" TEXT;

CREATE FUNCTION agent_trigger_history_audience(trigger_type "AgentTriggerType", agent_id UUID, config JSONB)
RETURNS TEXT LANGUAGE SQL IMMUTABLE AS $$
  SELECT CASE
    WHEN agent_id IS NULL OR (trigger_type = 'webhook' AND config->>'sentry' IS NOT NULL) THEN 'team'
    WHEN config->>'createdByUserId' IS NULL AND config->>'launchOrigin' IS NULL THEN 'team'
    WHEN jsonb_typeof(config->'createdByUserId') = 'string'
      AND config->>'createdByUserId' ~ '^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$'
      THEN lower(config->>'createdByUserId')
    ELSE NULL
  END;
$$;

-- Unconverted rows still have the audience they held before this feature. A
-- revised row with no delivery-time revision cannot establish its old audience.
UPDATE "agent_trigger_deliveries" AS d
SET "history_audience" = agent_trigger_history_audience(t."type", t."agent_id", t."config")
FROM "agent_triggers" AS t
WHERE t."id" = d."trigger_id"
  AND (to_jsonb(d)->>'visibility_revision') IS NOT DISTINCT FROM (t."config"->>'visibilityRevision');

-- Intermediate deployments may already have changed a trigger. Any queued
-- event whose original acceptance time is unknown predates this boundary.
UPDATE "agent_triggers"
SET "visibility_changed_at" = clock_timestamp()
WHERE "config"->>'visibilityRevision' IS NOT NULL;

CREATE FUNCTION stamp_agent_trigger_delivery_audience()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE
  current_trigger agent_triggers%ROWTYPE;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW."history_audience" IS DISTINCT FROM OLD."history_audience" THEN
      RAISE EXCEPTION 'Trigger delivery history audience is immutable';
    END IF;
    RETURN NEW;
  END IF;

  SELECT * INTO current_trigger FROM "agent_triggers"
  WHERE "id" = NEW."trigger_id" FOR NO KEY UPDATE;
  NEW."history_audience" := NULL;
  -- Read the separate nullable delivery revision even if its migration is
  -- applied after this one. Stale or unproven new rows remain unreadable.
  IF FOUND AND (to_jsonb(NEW)->>'visibility_revision')
      IS NOT DISTINCT FROM (current_trigger."config"->>'visibilityRevision') THEN
    NEW."history_audience" := agent_trigger_history_audience(
      current_trigger."type", current_trigger."agent_id", current_trigger."config"
    );
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER agent_trigger_delivery_history_audience
BEFORE INSERT OR UPDATE OF "history_audience" ON "agent_trigger_deliveries"
FOR EACH ROW EXECUTE FUNCTION stamp_agent_trigger_delivery_audience();

CREATE FUNCTION stamp_agent_trigger_visibility_change()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE
  organization_id TEXT;
BEGIN
  IF (OLD."config"->>'visibilityRevision') IS DISTINCT FROM (NEW."config"->>'visibilityRevision')
    OR agent_trigger_history_audience(OLD."type", OLD."agent_id", OLD."config")
      IS DISTINCT FROM agent_trigger_history_audience(NEW."type", NEW."agent_id", NEW."config") THEN
    IF NEW."type" = 'event' AND NEW."event_name" IS NULL THEN
      SELECT COALESCE(
        (SELECT a."organization_id" FROM "agents" a WHERE a."id" = NEW."agent_id"),
        (SELECT c."organization_id" FROM "channels" c WHERE c."id" = NEW."target_channel_id")
      )::TEXT INTO organization_id;
      -- The acceptance timestamp must order the transactions, including an
      -- event inserted after this update but before this ownership change commits.
      PERFORM pg_advisory_xact_lock(hashtextextended('trigger-event-audience:' || organization_id, 0));
    END IF;
    NEW."visibility_changed_at" := clock_timestamp();
  ELSE
    NEW."visibility_changed_at" := OLD."visibility_changed_at";
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER agent_trigger_visibility_changed_at
BEFORE UPDATE OF "config", "visibility_changed_at" ON "agent_triggers"
FOR EACH ROW EXECUTE FUNCTION stamp_agent_trigger_visibility_change();

-- Queue enqueued_at also schedules retries. Capture the original acceptance
-- separately so a deferred delivery cannot cross a visibility transition.
CREATE FUNCTION stamp_trigger_event_acceptance()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."topic" = 'trigger.event.dispatch' AND jsonb_typeof(NEW."payload") = 'object' THEN
    IF TG_OP = 'INSERT' THEN
      PERFORM pg_advisory_xact_lock_shared(hashtextextended(
        'trigger-event-audience:' || lower(NEW."payload"#>>'{actorContext,tenant,organizationId}'), 0
      ));
      NEW."payload" := jsonb_set(NEW."payload", '{acceptedAt}', to_jsonb(clock_timestamp()));
    ELSIF OLD."payload" ? 'acceptedAt' THEN
      NEW."payload" := jsonb_set(NEW."payload", '{acceptedAt}', OLD."payload"->'acceptedAt');
    ELSE
      NEW."payload" := NEW."payload" - 'acceptedAt';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trigger_event_acceptance
BEFORE INSERT OR UPDATE OF "payload" ON "queue_jobs"
FOR EACH ROW EXECUTE FUNCTION stamp_trigger_event_acceptance();

COMMIT;
