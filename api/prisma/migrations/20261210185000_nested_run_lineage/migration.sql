-- Store attribution on the private admission receipt. A Trigger's public config,
-- payload and the child execution context never receive the parent's authority.
ALTER TABLE agent_triggers
  ADD COLUMN nested_parent_trigger_id uuid,
  ADD COLUMN nested_root_trigger_id uuid,
  ADD CONSTRAINT nested_trigger_ancestry CHECK ((nested_parent_trigger_id IS NULL) = (nested_root_trigger_id IS NULL));
ALTER TABLE independent_run_admission_receipts ADD COLUMN nested_lineage jsonb;

CREATE FUNCTION nested_launch_subject(authority jsonb, local_install boolean)
RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN local_install THEN COALESCE(
    authority #>> '{actionContext,authorizerOrigin,userId}',
    CASE WHEN authority #>> '{actor,actorType}' = 'user' THEN authority #>> '{actor,actorId}' END,
    authority #>> '{actionContext,effectiveUserId}')
  ELSE COALESCE(authority #>> '{actionContext,authorizerOrigin,uoaIdentity,subject}',
    authority #>> '{actionContext,uoaIdentity,subject}') END
$$;

-- Called only after the launch-family check. An occurrence authorizes no other
-- queue or attempt write. In particular it cannot be submitted as a root.
CREATE FUNCTION bind_nested_run_occurrence(
  candidate uuid, destination_agent uuid, parent_run uuid, controller_delivery uuid,
  controller_authority jsonb, prior_attempt uuid, workflow_retry_authority jsonb, continuation boolean, restarting boolean,
  restart_delivery uuid, org uuid, is_verified boolean
) RETURNS jsonb LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  previous jsonb;
  inherited jsonb;
  source_delivery uuid;
  source_trigger uuid;
  source_authority jsonb;
  source_subject text;
  responsible text;
  local_install boolean;
  occurrence uuid;
  trigger_id_new uuid;
BEGIN
  PERFORM 1 FROM runs WHERE id = candidate FOR UPDATE;
  IF NOT is_verified THEN RAISE EXCEPTION 'INDEPENDENT_RUN_ADMISSION_REQUIRED' USING ERRCODE = 'N5101'; END IF;
  SELECT nested_lineage INTO previous FROM independent_run_admission_receipts WHERE run_id = candidate;
  IF previous IS NOT NULL THEN RETURN previous; END IF;
  SELECT external_org_id IS NULL INTO STRICT local_install FROM organizations WHERE id = org;

  IF prior_attempt IS NOT NULL THEN
    SELECT receipt.nested_lineage INTO inherited FROM independent_run_admission_receipts receipt
      JOIN runs prior ON prior.id = receipt.run_id JOIN runs next ON next.id = candidate
      WHERE prior.id = prior_attempt AND receipt.verified AND launch_run_contributors_current(prior.id)
        AND prior.agent_id = next.agent_id AND prior.thread_id = next.thread_id
        AND prior.authorization_origin IS NOT NULL AND (prior.authorization_origin = next.authorization_origin
          OR (workflow_retry_authority IS NOT NULL
            AND prior.authorization_origin #>> '{actor,actorId}' = workflow_retry_authority #>> '{actor,actorId}'
            AND prior.authorization_origin #>> '{actor,actorType}' = workflow_retry_authority #>> '{actor,actorType}'
            AND prior.authorization_origin #> '{actionContext,uoaIdentity}' IS NOT DISTINCT FROM
              workflow_retry_authority #> '{actionContext,uoaIdentity}'));
    IF inherited IS NULL THEN RAISE EXCEPTION 'INDEPENDENT_RUN_ADMISSION_REQUIRED' USING ERRCODE = 'N5101'; END IF;
    IF inherited->>'rootDeliveryId' IS NULL OR NOT launch_delivery_is_current(
      (inherited->>'rootDeliveryId')::uuid, (inherited->>'rootTriggerId')::uuid)
    THEN RAISE EXCEPTION 'INDEPENDENT_RUN_ADMISSION_REQUIRED' USING ERRCODE = 'N5101'; END IF;
    RETURN inherited;
  END IF;

  IF parent_run IS NOT NULL THEN
    SELECT receipt.nested_lineage, parent.trigger_delivery_id, parent.authorization_origin
      INTO inherited, source_delivery, source_authority
      FROM runs parent LEFT JOIN independent_run_admission_receipts receipt ON receipt.run_id = parent.id
      CROSS JOIN independent_run_admission_fence fence
      WHERE parent.id = parent_run AND parent.id <> candidate AND launch_run_has_evidence(parent.id, fence.cutoff)
        AND launch_run_contributors_current(parent.id);
    IF NOT FOUND THEN RAISE EXCEPTION 'INDEPENDENT_RUN_ADMISSION_REQUIRED' USING ERRCODE = 'N5101'; END IF;
  END IF;
  IF controller_delivery IS NOT NULL THEN
    source_delivery := controller_delivery;
    source_authority := controller_authority;
    inherited := NULL;
  END IF;
  IF inherited IS NOT NULL THEN
    source_delivery := (inherited->>'deliveryId')::uuid;
    source_subject := inherited->>'responsibleSubject';
  END IF;
  SELECT delivery.trigger_id, CASE
    WHEN inherited IS NOT NULL THEN source_subject
    WHEN delivery.source = 'manual' AND (delivery.history_audience IS NULL
      OR delivery.history_audience = 'team' OR manual.origin IS NOT NULL) THEN
      CASE WHEN manual.origin->>'organizationId' = org::text AND manual.origin->>'teamId' =
        (SELECT launch_task_set_room_team(t.channel_id)::text FROM runs r JOIN threads t ON t.id = r.thread_id
          WHERE r.id = candidate)
        THEN CASE WHEN local_install THEN manual.origin->>'userId' ELSE manual.origin #>> '{uoaIdentity,subject}' END END
    WHEN delivery.source = 'explicit_human_start' AND delivery.payload->>'kind' = 'conversation_message' THEN
      CASE WHEN delivery.payload->>'organizationId' = org::text THEN
        CASE WHEN local_install THEN delivery.payload->>'actorId' ELSE delivery.payload->>'uoaSubject' END END
    ELSE COALESCE(nested_launch_subject(source_authority, local_install),
      CASE WHEN local_install AND delivery.source = 'explicit_human_start'
        AND delivery.payload->>'organizationId' = org::text THEN delivery.payload->>'actorId' END) END
    INTO source_trigger, source_subject FROM agent_trigger_deliveries delivery
    CROSS JOIN LATERAL (SELECT to_jsonb(delivery) #> '{manual_authority,invokerOrigin}' AS origin) manual
    WHERE delivery.id = source_delivery AND delivery.status IN ('delivered','pending')
      AND (controller_delivery IS NULL OR delivery.source IS DISTINCT FROM 'explicit_human_start'
        OR (delivery.payload->>'organizationId' = org::text AND delivery.payload->>'actorId' =
          COALESCE(source_authority #>> '{actionContext,authorizerOrigin,userId}',
            source_authority #>> '{actor,actorId}')));
  IF inherited IS NULL AND NOT launch_delivery_is_current(source_delivery, source_trigger) THEN
    RAISE EXCEPTION 'INDEPENDENT_RUN_ADMISSION_REQUIRED' USING ERRCODE = 'N5101';
  END IF;
  IF source_trigger IS NULL OR nullif(source_subject, '') IS NULL THEN
    RAISE EXCEPTION 'INDEPENDENT_RUN_ADMISSION_REQUIRED' USING ERRCODE = 'N5101';
  END IF;

  IF continuation THEN
    RETURN COALESCE(inherited, jsonb_build_object('deliveryId',source_delivery,'triggerId',source_trigger,
      'rootTriggerId',source_trigger,'rootDeliveryId',source_delivery,'responsibleSubject',source_subject,
      'originSubject',source_subject));
  END IF;

  IF restarting THEN
    SELECT delivery.id, trigger.id, CASE WHEN local_install AND resumer.uoa_sub IS NULL
        THEN resumer.id::text WHEN NOT local_install THEN resumer.uoa_sub END
      INTO occurrence, trigger_id_new, responsible
      FROM agent_trigger_deliveries delivery JOIN agent_triggers trigger ON trigger.id = delivery.trigger_id
      JOIN users resumer ON resumer.id::text = delivery.payload->>'actorId'
      WHERE delivery.id = restart_delivery AND delivery.source = 'explicit_human_start'
        AND delivery.status = 'delivered' AND trigger.agent_id = destination_agent
        AND delivery.payload->>'kind' = 'run_restart' AND delivery.payload->>'subjectId' = parent_run::text
        AND delivery.payload->>'organizationId' = org::text;
    IF nullif(responsible,'') IS NULL THEN RAISE EXCEPTION 'INDEPENDENT_RUN_ADMISSION_REQUIRED' USING ERRCODE = 'N5101'; END IF;
  ELSE
    trigger_id_new := gen_random_uuid();
    occurrence := gen_random_uuid();
    responsible := source_subject;
    INSERT INTO agent_triggers (id, agent_id, type, status, enabled, updated_at, last_fired_at, retired_at)
      VALUES (trigger_id_new, destination_agent, 'manual', 'paused', false, now(), now(), now());
    INSERT INTO agent_trigger_deliveries (id,trigger_id,source,status,delivered_at)
      VALUES (occurrence, trigger_id_new, 'nested_agent_start','delivered',now());
  END IF;
  UPDATE agent_triggers SET nested_parent_trigger_id = source_trigger,
    nested_root_trigger_id = COALESCE((inherited->>'rootTriggerId')::uuid,source_trigger)
    WHERE id = trigger_id_new;
  RETURN jsonb_build_object('deliveryId',occurrence,'triggerId',trigger_id_new,
    'rootTriggerId',COALESCE(inherited->>'rootTriggerId',source_trigger::text),
    'rootDeliveryId',COALESCE(inherited->>'rootDeliveryId',source_delivery::text),
    'parentTriggerId',source_trigger,'parentDeliveryId',source_delivery,'parentRunId',parent_run,
    'originSubject',COALESCE(inherited->>'originSubject',source_subject),'responsibleSubject',responsible);
END;
$$;

-- A nested one-shot is never valid input to launch_origin_is_admitted.
-- Only a verified receipt can retain it among its revocable contributors.
CREATE OR REPLACE FUNCTION launch_run_contributors_current(candidate_run uuid)
RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog, public SET jit = off AS $$
SELECT (r.trigger_delivery_id IS NULL OR launch_delivery_is_current(r.trigger_delivery_id, r.trigger_id))
  AND NOT EXISTS (
    SELECT 1 FROM unnest(r.drained_trigger_delivery_ids || COALESCE(proof.trigger_delivery_ids, '{}')) retained(id)
    WHERE id IS DISTINCT FROM r.trigger_delivery_id AND NOT launch_delivery_is_current(id, NULL)
      AND NOT EXISTS (SELECT 1 FROM agent_trigger_deliveries d JOIN agent_triggers t ON t.id = d.trigger_id
        WHERE proof.verified AND proof.nested_lineage IS NOT NULL AND d.id = retained.id
          AND d.source = 'nested_agent_start' AND d.status = 'delivered' AND t.type = 'manual'
          AND NOT t.enabled AND t.status = 'paused' AND t.retired_at IS NOT NULL
          AND t.nested_parent_trigger_id IS NOT NULL AND d.launch_revision = t.launch_revision)
  )
FROM runs r LEFT JOIN independent_run_admission_receipts proof ON proof.run_id = r.id WHERE r.id = candidate_run;
$$;

CREATE FUNCTION retain_nested_run_occurrence() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.trigger_delivery_ids := ARRAY(SELECT DISTINCT id FROM unnest(NEW.trigger_delivery_ids || ARRAY[
    (NEW.nested_lineage->>'deliveryId')::uuid, (NEW.nested_lineage->>'rootDeliveryId')::uuid,
    (NEW.nested_lineage->>'parentDeliveryId')::uuid]) retained(id) WHERE id IS NOT NULL);
  RETURN NEW;
END;
$$;

CREATE TRIGGER retain_nested_run_occurrence BEFORE INSERT ON independent_run_admission_receipts
FOR EACH ROW WHEN (NEW.nested_lineage IS NOT NULL) EXECUTE FUNCTION retain_nested_run_occurrence();

-- Applies at the worker boundary as well as the insert fence. A job queued by
-- an older writer cannot supply missing provenance with its execution identity.
CREATE FUNCTION nested_run_requires_occurrence(candidate uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
  SELECT r.continuation_of_run_id IS NOT NULL OR r.restart_of_run_id IS NOT NULL
    OR r.launch_parent_run_id IS NOT NULL OR r.delegation_invocation_id IS NOT NULL
    OR r.task_set_controller_delivery_id IS NOT NULL
    OR EXISTS (SELECT 1 FROM task_set_attempts attempt WHERE attempt.run_id = r.id)
    OR EXISTS (SELECT 1 FROM messages m JOIN agent_mailbox_messages mail
        ON m.client_message_id = 'mailbox:' || mail.id::text
      WHERE m.id = r.trigger_message_id AND m.thread_id = r.thread_id AND m.role = 'system'
        AND mail.to_agent_id = r.agent_id AND (mail.originating_run_id IS NOT NULL
          OR mail.peer_delegation_depth IS NOT NULL OR (mail.from_agent_id IS NOT NULL AND mail.trigger_delivery_id IS NULL)
          OR mail.workflow_step_run_id IS NOT NULL OR mail.task_set_id IS NOT NULL))
  FROM runs r WHERE r.id = candidate;
$$;

CREATE FUNCTION require_nested_run_occurrence() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.write_permit = 'task_set_attempt' OR nested_run_requires_occurrence(NEW.run_id) THEN
    RAISE EXCEPTION 'INDEPENDENT_RUN_ADMISSION_REQUIRED' USING ERRCODE = 'N5101';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER require_nested_run_occurrence BEFORE INSERT OR UPDATE OF write_permit ON independent_run_admission_receipts
FOR EACH ROW WHEN (NEW.write_permit IS NOT NULL AND NEW.nested_lineage IS NULL)
EXECUTE FUNCTION require_nested_run_occurrence();
