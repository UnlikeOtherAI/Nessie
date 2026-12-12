-- The queue-backed publisher is independent of the rule owner's or agent's authority.
CREATE FUNCTION nested_event_publisher_subject(delivery agent_trigger_deliveries, org uuid, team uuid)
RETURNS text LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
  SELECT nested_explicit_start_subject(jsonb_build_object(
    'actorId', receipt->>'userId', 'uoaSubject', receipt #>> '{uoaIdentity,subject}',
    'organizationId', receipt->>'organizationId', 'teamId', receipt->>'teamId'), org, team)
  FROM (SELECT delivery.event_publisher AS receipt) publisher JOIN organizations tenant ON tenant.id = org
  WHERE delivery.source LIKE 'event:%' AND nullif(receipt->>'queueJobId','') IS NOT NULL
    AND nullif(receipt->>'requestId','') IS NOT NULL AND
    ((tenant.external_org_id IS NULL AND EXISTS (
      SELECT 1 FROM organization_members om JOIN team_members tm ON tm.user_id = om.user_id
      WHERE om.organization_id = org AND tm.team_id = team AND om.user_id::text = receipt->>'userId'
        AND om.deactivated_at IS NULL AND om.role IN ('owner','admin')))
    OR (tenant.external_org_id IS NOT NULL AND EXISTS (
      SELECT 1 FROM teams t WHERE t.id = team AND t.external_org_id = tenant.external_org_id
        AND t.external_org_id = receipt #>> '{uoaIdentity,organizationId}'
        AND t.external_team_id = receipt #>> '{uoaIdentity,teamId}')))
$$;

CREATE OR REPLACE FUNCTION bind_nested_run_occurrence(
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
  owning_team uuid;
  local_install boolean;
  occurrence uuid;
  trigger_id_new uuid;
BEGIN
  PERFORM 1 FROM runs WHERE id = candidate FOR UPDATE;
  IF NOT is_verified THEN RAISE EXCEPTION 'INDEPENDENT_RUN_ADMISSION_REQUIRED' USING ERRCODE = 'N5101'; END IF;
  SELECT nested_lineage INTO previous FROM independent_run_admission_receipts WHERE run_id = candidate;
  IF previous IS NOT NULL THEN
    IF NOT launch_run_contributors_current(candidate) THEN
      RAISE EXCEPTION 'INDEPENDENT_RUN_ADMISSION_REQUIRED' USING ERRCODE = 'N5101';
    END IF;
    RETURN previous;
  END IF;
  SELECT external_org_id IS NULL INTO STRICT local_install FROM organizations WHERE id = org;

  SELECT launch_task_set_room_team(t.channel_id) INTO STRICT owning_team
    FROM runs r JOIN threads t ON t.id = r.thread_id WHERE r.id = candidate;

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
        owning_team::text
        THEN CASE WHEN local_install THEN manual.origin->>'userId' ELSE manual.origin #>> '{uoaIdentity,subject}' END END
    WHEN delivery.source LIKE 'event:%' THEN nested_event_publisher_subject(delivery, org, owning_team)
    WHEN delivery.source = 'explicit_human_start' THEN nested_explicit_start_subject(delivery.payload, org, owning_team)
    WHEN delivery.source IN ('channel_policy','agent.reminder','clients.service','personal_sms.booking_request','personal_voice.booking_request') THEN nested_sponsored_subject(delivery, org, owning_team)
    ELSE nested_launch_subject(source_authority, local_install) END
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
    SELECT delivery.id, trigger.id, nested_explicit_start_subject(delivery.payload, org, owning_team)
      INTO occurrence, trigger_id_new, responsible
      FROM agent_trigger_deliveries delivery JOIN agent_triggers trigger ON trigger.id = delivery.trigger_id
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
  AND (proof.nested_lineage IS NULL OR NOT EXISTS (
    SELECT 1 FROM agent_trigger_deliveries d
    WHERE d.id = ANY(proof.trigger_delivery_ids) AND d.source = 'explicit_human_start'
      AND nested_explicit_start_subject(d.payload, c.organization_id, launch_task_set_room_team(c.id)) IS NULL))
  AND (proof.nested_lineage IS NULL OR NOT EXISTS (
    SELECT 1 FROM agent_trigger_deliveries event
    WHERE event.id = ANY(proof.trigger_delivery_ids) AND event.source LIKE 'event:%'
      AND (nested_event_publisher_subject(event, c.organization_id, launch_task_set_room_team(c.id)) IS NULL
        OR (event.id::text = proof.nested_lineage->>'rootDeliveryId' AND
          nested_event_publisher_subject(event, c.organization_id, launch_task_set_room_team(c.id))
            IS DISTINCT FROM proof.nested_lineage->>'originSubject'))))
  AND NOT EXISTS (SELECT 1 FROM agent_trigger_deliveries root
    WHERE root.id::text = proof.nested_lineage->>'rootDeliveryId' AND root.source IN ('channel_policy','agent.reminder','clients.service','personal_sms.booking_request','personal_voice.booking_request')
      AND (nested_sponsored_subject(root, c.organization_id, launch_task_set_room_team(c.id)) IS NULL
        OR nested_sponsored_subject(root, c.organization_id, launch_task_set_room_team(c.id))
          IS DISTINCT FROM proof.nested_lineage->>'originSubject'))
FROM runs r JOIN threads thread ON thread.id = r.thread_id JOIN channels c ON c.id = thread.channel_id
LEFT JOIN independent_run_admission_receipts proof ON proof.run_id = r.id WHERE r.id = candidate_run;
$$;
