CREATE FUNCTION security.dispatch_reduce_comms_reply_expiry(input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $comms$
DECLARE receipt security.sweep_claim_receipts:=security.dispatch_maintenance_begin(input,
 'dispatch_reduce_comms_reply_expiry','stale_comms_reply'); message record; stream record; endpoint record;
 conversation record; action record; next_state text; current_state text; oldest timestamp; newest timestamp;
 changed boolean:=false; fence_unchanged boolean; explicit_state boolean; retain_action boolean:=false;
 next_conversation_state public."CommsConversationState"; clear_outcome boolean:=false;
BEGIN
 SELECT NULL::uuid AS id,NULL::text AS state,NULL::text AS message_id,NULL::uuid AS client_request_id,
  NULL::uuid AS connection_id INTO action;
 SELECT id,stream_id,conversation_id,client_request_id,send_action_id,delivery_state,created_at,dispatched_at
  INTO message FROM public.comms_messages WHERE id=receipt.target_key::uuid
   AND organization_id=receipt.organization_id AND team_id=receipt.team_id AND isolation_state='active'
   AND kind='outbound' AND client_request_id IS NOT NULL;
 IF message.id IS NULL OR message.stream_id IS NULL OR message.delivery_state NOT IN ('pending','dispatching') THEN
  PERFORM security.dispatch_maintenance_finish(); RETURN '{"changed":false}'::jsonb; END IF;
 SELECT id,endpoint_id,send_claim_id,send_claim_fence_revision INTO stream FROM public.comms_streams
  WHERE id=message.stream_id AND organization_id=receipt.organization_id AND team_id=receipt.team_id AND isolation_state='active';
 IF stream.id IS NULL THEN PERFORM security.dispatch_maintenance_finish(); RETURN '{"changed":false}'::jsonb; END IF;
 PERFORM pg_advisory_xact_lock(hashtext(stream.endpoint_id::text));
 PERFORM pg_advisory_xact_lock(hashtext(stream.id::text));
 SELECT id,mailbox_connection_id,meta_page_connection_id INTO endpoint FROM public.comms_endpoints
  WHERE id=stream.endpoint_id AND organization_id=receipt.organization_id AND team_id=receipt.team_id
   AND isolation_state='active';
 SELECT id,endpoint_id,send_claim_id,send_claim_fence_revision INTO stream FROM public.comms_streams
  WHERE id=message.stream_id AND organization_id=receipt.organization_id AND team_id=receipt.team_id
   AND isolation_state='active' FOR UPDATE;
 SELECT id,state,send_fence_revision INTO conversation FROM public.comms_conversations
  WHERE id=message.conversation_id AND organization_id=receipt.organization_id AND team_id=receipt.team_id
   AND isolation_state='active' FOR UPDATE;
 SELECT delivery_state INTO current_state FROM public.comms_messages WHERE id=message.id
  AND organization_id=receipt.organization_id AND team_id=receipt.team_id AND isolation_state='active' FOR UPDATE;
 IF conversation.id IS NULL OR current_state NOT IN ('pending','dispatching') THEN
  PERFORM security.dispatch_maintenance_finish(); RETURN '{"changed":false}'::jsonb; END IF;
 IF endpoint.meta_page_connection_id IS NOT NULL THEN
  IF COALESCE(CASE WHEN current_state='dispatching' THEN message.dispatched_at END,message.created_at)
    >statement_timestamp()-interval '2 minutes' THEN
   PERFORM security.dispatch_maintenance_finish(); RETURN '{"changed":false}'::jsonb; END IF;
  next_state:=CASE WHEN current_state='dispatching' THEN 'delivery_unknown' ELSE 'failed' END;
 ELSE
  SELECT id,state,message_id,client_request_id,connection_id INTO action FROM public.mailbox_send_actions
   WHERE organization_id=receipt.organization_id AND team_id=receipt.team_id AND isolation_state='active'
    AND client_request_id=message.client_request_id AND connection_id=endpoint.mailbox_connection_id
   ORDER BY id LIMIT 1;
  IF action.id IS NULL AND message.send_action_id IS NOT NULL THEN
   SELECT id,state,message_id,client_request_id,connection_id INTO action FROM public.mailbox_send_actions
    WHERE id=message.send_action_id AND organization_id=receipt.organization_id AND team_id=receipt.team_id
     AND isolation_state='active';
  END IF;
  IF action.id IS NOT NULL AND (action.client_request_id IS DISTINCT FROM message.client_request_id
   OR action.connection_id IS DISTINCT FROM endpoint.mailbox_connection_id) THEN
   next_state:='delivery_unknown'; retain_action:=true;
  ELSIF action.state='sent' THEN next_state:='sent';
  ELSIF action.state IN ('dispatching','delivery_unknown') THEN next_state:=action.state::text;
  ELSIF endpoint.mailbox_connection_id IS NULL THEN next_state:='delivery_unknown'; retain_action:=true;
  ELSIF message.created_at<=statement_timestamp()-interval '2 minutes' THEN next_state:='failed';
  ELSE PERFORM security.dispatch_maintenance_finish(); RETURN '{"changed":false}'::jsonb; END IF;
 END IF;
 UPDATE public.comms_messages SET delivery_state=next_state::public."CommsDeliveryState",
  send_action_id=CASE WHEN endpoint.meta_page_connection_id IS NOT NULL OR retain_action THEN send_action_id ELSE action.id END,
  rfc_message_id=CASE WHEN endpoint.meta_page_connection_id IS NOT NULL OR retain_action THEN rfc_message_id ELSE action.message_id END,
  provider_message_id=CASE WHEN next_state='sent' THEN action.message_id ELSE provider_message_id END
  WHERE id=message.id AND organization_id=receipt.organization_id AND team_id=receipt.team_id
   AND isolation_state='active' AND delivery_state IN ('pending','dispatching');
 changed:=FOUND;
 IF changed AND next_state IN ('sent','failed') THEN
  IF next_state='sent' THEN
   UPDATE public.comms_messages SET replied_at=statement_timestamp() WHERE conversation_id=message.conversation_id
    AND stream_id=message.stream_id AND kind='inbound' AND reply_claim_id=message.client_request_id
    AND replied_at IS NULL AND no_reply_needed_at IS NULL AND organization_id=receipt.organization_id
    AND team_id=receipt.team_id AND isolation_state='active';
  END IF;
  UPDATE public.comms_messages SET reply_claim_id=NULL WHERE conversation_id=message.conversation_id
   AND stream_id=message.stream_id AND reply_claim_id=message.client_request_id
   AND organization_id=receipt.organization_id AND team_id=receipt.team_id AND isolation_state='active';
  SELECT min(occurred_at) INTO oldest FROM public.comms_messages WHERE conversation_id=message.conversation_id
   AND kind='inbound' AND imported_at IS NULL AND replied_at IS NULL AND no_reply_needed_at IS NULL
   AND organization_id=receipt.organization_id AND team_id=receipt.team_id AND isolation_state='active';
  SELECT max(occurred_at) INTO newest FROM public.comms_messages WHERE conversation_id=message.conversation_id
   AND organization_id=receipt.organization_id AND team_id=receipt.team_id AND isolation_state='active';
  fence_unchanged:=stream.send_claim_id=message.client_request_id
   AND stream.send_claim_fence_revision=conversation.send_fence_revision;
  explicit_state:=NOT COALESCE(fence_unchanged,false) AND conversation.state IN ('resolved','snoozed','closed_inactivity');
  UPDATE public.comms_streams SET send_claim_id=NULL,send_claimed_at=NULL,send_claim_fence_revision=NULL,
   updated_at=statement_timestamp() WHERE id=stream.id AND send_claim_id=message.client_request_id
    AND organization_id=receipt.organization_id AND team_id=receipt.team_id AND isolation_state='active';
  next_conversation_state:=conversation.state;
  IF conversation.state<>'needs_routing' AND NOT COALESCE(explicit_state,false) THEN
   IF oldest IS NOT NULL THEN next_conversation_state:='needs_reply'; clear_outcome:=true;
   ELSIF next_state='sent' AND (COALESCE(fence_unchanged,false)
    OR conversation.state IN ('needs_reply','waiting_on_customer')) THEN
    next_conversation_state:='waiting_on_customer'; clear_outcome:=true;
   END IF;
  END IF;
  IF clear_outcome THEN
   UPDATE public.comms_conversations SET revision=revision+1,oldest_needs_reply_at=oldest,latest_message_at=newest,
    state=next_conversation_state,resolution_outcome=NULL,updated_at=statement_timestamp()
    WHERE id=conversation.id AND organization_id=receipt.organization_id AND team_id=receipt.team_id
     AND isolation_state='active';
  ELSE
   UPDATE public.comms_conversations SET revision=revision+1,oldest_needs_reply_at=oldest,latest_message_at=newest,
    state=next_conversation_state,updated_at=statement_timestamp() WHERE id=conversation.id
     AND organization_id=receipt.organization_id AND team_id=receipt.team_id AND isolation_state='active';
  END IF;
 END IF;
 PERFORM security.dispatch_maintenance_finish(); RETURN jsonb_build_object('changed',changed);
END $comms$;
