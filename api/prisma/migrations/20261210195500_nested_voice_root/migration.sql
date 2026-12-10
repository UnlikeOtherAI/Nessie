-- A voice session admits a human chat turn. Its recipient's children keep chat as
-- their immediate source and the admitted voice occurrence as their root.
CREATE OR REPLACE FUNCTION retain_nested_run_occurrence() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  chat agent_trigger_deliveries%ROWTYPE;
  voice agent_trigger_deliveries%ROWTYPE;
BEGIN
  SELECT * INTO chat FROM agent_trigger_deliveries
    WHERE id = (NEW.nested_lineage->>'rootDeliveryId')::uuid
      AND trigger_id = (NEW.nested_lineage->>'rootTriggerId')::uuid AND source = 'explicit_human_start'
      AND payload->>'kind' = 'conversation_message' AND payload ?| ARRAY['parentDeliveryId','parentTriggerId'];
  IF FOUND THEN
    SELECT d.* INTO voice FROM agent_trigger_deliveries d JOIN agent_triggers rule ON rule.id = d.trigger_id
      WHERE d.id = (chat.payload->>'parentDeliveryId')::uuid AND d.trigger_id = (chat.payload->>'parentTriggerId')::uuid
        AND d.source = 'realtime_voice' AND d.dedupe_key = d.id::text AND rule.type = 'event'
        AND d.payload->>'organizationId' = chat.payload->>'organizationId' AND d.payload->>'teamId' = chat.payload->>'teamId'
        AND d.payload->>'responsibleUserId' = chat.payload->>'actorId'
        AND d.payload->>'responsibleSubject' = COALESCE(chat.payload->>'uoaSubject',chat.payload->>'actorId')
        AND d.payload->>'responsibleSubject' = NEW.nested_lineage->>'originSubject'
        AND launch_delivery_is_current(chat.id, chat.trigger_id) AND launch_delivery_is_current(d.id, d.trigger_id);
    IF NOT FOUND THEN RAISE EXCEPTION 'INDEPENDENT_RUN_ADMISSION_REQUIRED' USING ERRCODE = 'N5101'; END IF;
    NEW.nested_lineage := NEW.nested_lineage || jsonb_build_object('rootDeliveryId',voice.id,'rootTriggerId',voice.trigger_id);
    IF NEW.nested_lineage->>'deliveryId' = chat.id::text THEN
      -- A true continuation of the chat turn reuses that turn's delivery.
      NEW.nested_lineage := NEW.nested_lineage || jsonb_build_object('parentDeliveryId',voice.id,'parentTriggerId',voice.trigger_id);
    ELSE
      UPDATE agent_triggers SET nested_root_trigger_id = voice.trigger_id
        WHERE id = (NEW.nested_lineage->>'triggerId')::uuid AND nested_root_trigger_id = chat.trigger_id;
    END IF;
    NEW.trigger_delivery_ids := array_append(NEW.trigger_delivery_ids, chat.id);
  END IF;
  NEW.trigger_delivery_ids := ARRAY(SELECT DISTINCT id FROM unnest(NEW.trigger_delivery_ids || ARRAY[
    (NEW.nested_lineage->>'deliveryId')::uuid, (NEW.nested_lineage->>'rootDeliveryId')::uuid,
    (NEW.nested_lineage->>'parentDeliveryId')::uuid]) retained(id) WHERE id IS NOT NULL);
  RETURN NEW;
END;
$$;
