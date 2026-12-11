BEGIN;
-- Scope caller-supplied public event keys. Other dispatch producers retain their own keys.
ALTER TABLE agent_trigger_deliveries ADD COLUMN event_occurrence_key text;

CREATE FUNCTION public_event_occurrence_key(origin jsonb, event_type text, caller_key text)
RETURNS text LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE SET search_path = pg_catalog, public AS $$
  SELECT 'public-event:v2:' || encode(sha256(convert_to(
    string_agg(octet_length(field)::text || ':' || field, '' ORDER BY position), 'UTF8')), 'hex')
  FROM unnest(ARRAY[origin->>'organizationId', coalesce(origin->>'teamId',''), origin->>'userId',
    coalesce(origin #>> '{uoaIdentity,organizationId}',''), coalesce(origin #>> '{uoaIdentity,teamId}',''),
    coalesce(origin #>> '{uoaIdentity,subject}',''), event_type, caller_key]) WITH ORDINALITY AS fields(field,position)
$$;

CREATE FUNCTION public_event_job_key(envelope jsonb) RETURNS text
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE SET search_path = pg_catalog, public AS $$
  SELECT public_event_occurrence_key(jsonb_build_object('organizationId',ctx #>> '{tenant,organizationId}',
    'teamId',ctx #>> '{tenant,teamId}', 'userId',ctx #>> '{actor,actorId}',
    'uoaIdentity',ctx #> '{actionContext,uoaIdentity}'), envelope->>'eventType',envelope->>'dedupeKey')
  FROM (SELECT envelope->'actorContext' AS ctx) facts
  WHERE envelope->>'source' = 'event:' || (envelope->>'eventType') AND ctx #>> '{actor,actorType}' = 'user'
    AND nullif(ctx #>> '{actor,actorId}','') IS NOT NULL AND nullif(ctx #>> '{tenant,organizationId}','') IS NOT NULL
    AND nullif(envelope->>'dedupeKey','') IS NOT NULL
$$;

-- Old and new API processes meet at the same unique index during an upgrade.
CREATE FUNCTION scope_public_event_queue_key() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF NEW.topic = 'trigger.event.dispatch' AND NEW.payload->>'source' = 'event:' || (NEW.payload->>'eventType')
    AND NEW.payload->>'dedupeKey' IS NOT NULL THEN
    NEW.idempotency_key := public_event_job_key(NEW.payload);
    IF NEW.idempotency_key IS NULL THEN RAISE EXCEPTION 'EVENT_PUBLISHER_SOURCE_INVALID'; END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER scope_public_event_queue_key BEFORE INSERT ON queue_jobs
FOR EACH ROW EXECUTE FUNCTION scope_public_event_queue_key();

-- Historical keys remain visible. The additional unique key reserves the same known occurrence
-- after queue retention. A delivery with no surviving source stays unattributed.
UPDATE agent_trigger_deliveries d SET event_occurrence_key =
  public_event_occurrence_key(d.event_publisher, substr(d.source,7), substr(d.dedupe_key, length('event:' || d.trigger_id || ':')+1))
    || ':' || d.trigger_id
  WHERE d.event_publisher IS NOT NULL AND d.source LIKE 'event:%'
    AND starts_with(d.dedupe_key, 'event:' || d.trigger_id || ':');

-- A still-retained legacy job owns its one organization/key reservation. Only match its
-- source, original destination and delivery made during that reservation. Do not backfill an identity.
UPDATE agent_trigger_deliveries d SET event_occurrence_key = public_event_job_key(q.payload) || ':' || d.trigger_id
FROM agent_triggers t LEFT JOIN channels c ON c.id = t.target_channel_id
  LEFT JOIN workflow_installations w ON w.id = t.workflow_installation_id
  JOIN queue_jobs q ON q.topic = 'trigger.event.dispatch' AND q.idempotency_key =
    'trigger-event:' || coalesce(w.organization_id,c.organization_id) || ':' || (q.payload->>'dedupeKey')
WHERE t.id = d.trigger_id AND d.event_publisher IS NULL AND d.event_occurrence_key IS NULL
  AND d.source = q.payload->>'source' AND d.source = 'event:' || (q.payload->>'eventType')
  AND q.payload #>> '{actorContext,tenant,organizationId}' = coalesce(w.organization_id,c.organization_id)::text
  AND q.payload #>> '{actorContext,tenant,teamId}' = coalesce(w.team_id,
    launch_task_set_room_team(coalesce(w.channel_id,c.id)))::text
  AND d.dedupe_key = 'event:' || d.trigger_id || ':' || (q.payload->>'dedupeKey') AND d.created_at >= (q.enqueued_at AT TIME ZONE 'UTC')::timestamp(3);

CREATE UNIQUE INDEX public_event_delivery_occurrence ON agent_trigger_deliveries(event_occurrence_key)
WHERE event_occurrence_key IS NOT NULL;

UPDATE queue_jobs SET idempotency_key = public_event_job_key(payload)
WHERE topic = 'trigger.event.dispatch' AND idempotency_key =
  'trigger-event:' || (payload #>> '{actorContext,tenant,organizationId}') || ':' || (payload->>'dedupeKey')
  AND public_event_job_key(payload) IS NOT NULL;

-- A workflow with no explicit team belongs to its channel team. Match workflowInstallationInTeamWhere.
CREATE OR REPLACE FUNCTION stamp_open_event_publisher() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  job queue_jobs%ROWTYPE;
  ctx jsonb;
  owning_org uuid;
  owning_team uuid;
  expected_key text;
  occurrence text;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.event_occurrence_key IS DISTINCT FROM OLD.event_occurrence_key OR
        NEW.event_publisher IS DISTINCT FROM OLD.event_publisher OR
        ((OLD.source LIKE 'event:%' OR NEW.source LIKE 'event:%') AND
          (NEW.source, NEW.trigger_id, NEW.dedupe_key) IS DISTINCT FROM
          (OLD.source, OLD.trigger_id, OLD.dedupe_key)) THEN
      RAISE EXCEPTION 'EVENT_PUBLISHER_IMMUTABLE';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.source IS NULL OR NEW.source NOT LIKE 'event:%' THEN
    IF NEW.event_publisher IS NOT NULL OR NEW.event_occurrence_key IS NOT NULL THEN RAISE EXCEPTION 'EVENT_PUBLISHER_SOURCE_INVALID'; END IF;
    RETURN NEW;
  END IF;
  SELECT * INTO job FROM queue_jobs WHERE id = (NEW.event_publisher->>'queueJobId')::uuid
    AND topic = 'trigger.event.dispatch' FOR SHARE;
  ctx := job.payload->'actorContext';
  SELECT CASE WHEN w.id IS NULL THEN c.organization_id ELSE w.organization_id END,
      CASE WHEN w.id IS NULL THEN launch_task_set_room_team(c.id) ELSE COALESCE(w.team_id, launch_task_set_room_team(w.channel_id)) END INTO owning_org, owning_team
    FROM agent_triggers t LEFT JOIN channels c ON c.id = t.target_channel_id
    LEFT JOIN workflow_installations w ON w.id = t.workflow_installation_id
    WHERE t.id = NEW.trigger_id AND t.type = 'event' AND t.event_name IS NULL;
  expected_key := CASE WHEN nullif(job.payload->>'dedupeKey','') IS NULL
    THEN 'event-job:' || NEW.trigger_id || ':' || job.id
    ELSE 'event:' || NEW.trigger_id || ':' || (job.payload->>'dedupeKey') END;
  occurrence := public_event_job_key(job.payload) || ':' || NEW.trigger_id;
  IF job.id IS NULL OR owning_org IS NULL OR owning_team IS NULL
    OR job.payload->>'source' IS DISTINCT FROM NEW.source
    OR 'event:' || (job.payload->>'eventType') IS DISTINCT FROM NEW.source
    OR (NEW.dedupe_key IS DISTINCT FROM expected_key AND (occurrence IS NULL OR NEW.dedupe_key IS DISTINCT FROM occurrence))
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
  NEW.event_occurrence_key := occurrence;
  IF occurrence IS NOT NULL THEN
    NEW.dedupe_key := occurrence;
    NEW.event_publisher := NEW.event_publisher || jsonb_build_object('callerKey',job.payload->>'dedupeKey');
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER stamp_open_event_publisher ON agent_trigger_deliveries;
CREATE TRIGGER stamp_open_event_publisher BEFORE INSERT OR UPDATE OF event_publisher, event_occurrence_key, source, trigger_id, dedupe_key
ON agent_trigger_deliveries FOR EACH ROW EXECUTE FUNCTION stamp_open_event_publisher();
COMMIT;
