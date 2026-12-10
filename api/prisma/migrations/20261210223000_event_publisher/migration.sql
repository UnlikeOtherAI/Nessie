-- A public event's publisher comes from the queue envelope accepted by POST /api/events.
-- Leave historical deliveries without independent evidence unattributed.
ALTER TABLE agent_trigger_deliveries ADD COLUMN event_publisher jsonb;

CREATE FUNCTION stamp_open_event_publisher() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  job queue_jobs%ROWTYPE;
  ctx jsonb;
  owning_org uuid;
  owning_team uuid;
  expected_key text;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.event_publisher IS DISTINCT FROM OLD.event_publisher OR
        ((OLD.source LIKE 'event:%' OR NEW.source LIKE 'event:%') AND
          (NEW.source, NEW.trigger_id, NEW.dedupe_key) IS DISTINCT FROM
          (OLD.source, OLD.trigger_id, OLD.dedupe_key)) THEN
      RAISE EXCEPTION 'EVENT_PUBLISHER_IMMUTABLE';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.source IS NULL OR NEW.source NOT LIKE 'event:%' THEN
    IF NEW.event_publisher IS NOT NULL THEN RAISE EXCEPTION 'EVENT_PUBLISHER_SOURCE_INVALID'; END IF;
    RETURN NEW;
  END IF;
  SELECT * INTO job FROM queue_jobs WHERE id = (NEW.event_publisher->>'queueJobId')::uuid
    AND topic = 'trigger.event.dispatch' FOR SHARE;
  ctx := job.payload->'actorContext';
  SELECT COALESCE(c.organization_id, w.organization_id),
      COALESCE(launch_task_set_room_team(c.id), w.team_id) INTO owning_org, owning_team
    FROM agent_triggers t LEFT JOIN channels c ON c.id = t.target_channel_id
    LEFT JOIN workflow_installations w ON w.id = t.workflow_installation_id
    WHERE t.id = NEW.trigger_id AND t.type = 'event' AND t.event_name IS NULL;
  expected_key := CASE WHEN nullif(job.payload->>'dedupeKey','') IS NULL
    THEN 'event-job:' || NEW.trigger_id || ':' || job.id
    ELSE 'event:' || NEW.trigger_id || ':' || (job.payload->>'dedupeKey') END;
  IF job.id IS NULL OR owning_org IS NULL OR owning_team IS NULL
    OR job.payload->>'source' IS DISTINCT FROM NEW.source
    OR 'event:' || (job.payload->>'eventType') IS DISTINCT FROM NEW.source
    OR NEW.dedupe_key IS DISTINCT FROM expected_key
    OR ctx #>> '{actor,actorType}' IS DISTINCT FROM 'user'
    OR NOT COALESCE((ctx #> '{actor,roles}') ?| ARRAY['admin','owner'], false)
    OR nullif(ctx #>> '{actor,actorId}','') IS NULL OR nullif(ctx #>> '{actionContext,requestId}','') IS NULL
    OR ctx #>> '{tenant,organizationId}' IS DISTINCT FROM owning_org::text
    OR ctx #>> '{tenant,teamId}' IS DISTINCT FROM owning_team::text THEN
    RAISE EXCEPTION 'EVENT_PUBLISHER_SOURCE_INVALID';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM users u JOIN organizations o ON o.id = owning_org JOIN teams t ON t.id = owning_team
    WHERE u.id::text = ctx #>> '{actor,actorId}' AND (
      (o.external_org_id IS NULL AND u.uoa_sub IS NULL AND t.external_org_id IS NULL AND t.external_team_id IS NULL
        AND ctx #> '{actionContext,uoaIdentity}' IS NULL)
      OR (o.external_org_id IS NOT NULL AND u.uoa_sub = ctx #>> '{actionContext,uoaIdentity,subject}'
        AND t.external_org_id = o.external_org_id AND o.external_org_id = ctx #>> '{actionContext,uoaIdentity,organizationId}'
        AND t.external_team_id = ctx #>> '{actionContext,uoaIdentity,teamId}'))
  ) THEN RAISE EXCEPTION 'EVENT_PUBLISHER_TENANT_INVALID'; END IF;
  NEW.event_publisher := jsonb_build_object('userId', ctx #>> '{actor,actorId}',
    'organizationId', owning_org, 'teamId', owning_team, 'requestId', ctx #>> '{actionContext,requestId}',
    'queueJobId', job.id);
  IF ctx #> '{actionContext,uoaIdentity}' IS NOT NULL THEN
    NEW.event_publisher := NEW.event_publisher || jsonb_build_object('uoaIdentity',ctx #> '{actionContext,uoaIdentity}');
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER stamp_open_event_publisher BEFORE INSERT OR UPDATE OF event_publisher, source, trigger_id, dedupe_key
ON agent_trigger_deliveries FOR EACH ROW EXECUTE FUNCTION stamp_open_event_publisher();

CREATE FUNCTION keep_open_event_envelope() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF OLD.topic = 'trigger.event.dispatch' AND OLD.payload->>'source' LIKE 'event:%'
    AND (NEW.id, NEW.topic, NEW.payload) IS DISTINCT FROM (OLD.id, OLD.topic, OLD.payload) THEN
    RAISE EXCEPTION 'EVENT_PUBLISHER_ENVELOPE_IMMUTABLE';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER keep_open_event_envelope BEFORE UPDATE OF id, topic, payload ON queue_jobs
FOR EACH ROW EXECUTE FUNCTION keep_open_event_envelope();

