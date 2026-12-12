-- Seed an isolated database immediately before the content-history migration.
-- Keep the keys stable so the post-upgrade assertions also work across restarts.
DO $fixture$
DECLARE
  org uuid := md5('rollout-org')::uuid;
  project uuid := md5('rollout-project')::uuid;
  team uuid := md5('rollout-team')::uuid;
  account uuid := md5('rollout-account')::uuid;
  agent uuid := md5('rollout-agent')::uuid;
  request uuid := md5('rollout-request')::uuid;
  scenario text;
  stream uuid;
  convo uuid;
  sent uuid;
  send_key uuid;
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'outbox_items'
      AND column_name = 'sales_relationship_id') THEN RAISE EXCEPTION 'Requires the pre-lifecycle schema'; END IF;
  INSERT INTO organizations(id,updated_at) VALUES (org,now());
  INSERT INTO projects(id,organization_id,name,updated_at) VALUES (project,org,'rollout',now());
  INSERT INTO teams(id,project_id,updated_at) VALUES (team,project,now());
  INSERT INTO comms_endpoints(id,organization_id,team_id,provider,external_account_id,label,address,updated_at)
    VALUES (account,org,team,'email','rollout','rollout','sales@example.test',now());
  INSERT INTO agents(id,name,updated_at) VALUES (agent,'rollout',now());
  INSERT INTO outbox_requests(id,organization_id,team_id,agent_id,title,updated_at)
    VALUES (request,org,team,agent,'old request',now());
  FOREACH scenario IN ARRAY ARRAY['unanswered','answered','late','uncertain','unsent'] LOOP
    stream := md5(scenario || '-stream')::uuid;
    convo := md5(scenario || '-conversation')::uuid;
    sent := md5(scenario || '-message')::uuid;
    send_key := md5(scenario || '-key')::uuid;
    INSERT INTO comms_streams(id,endpoint_id,external_stream_id,customer_address,updated_at)
      VALUES (stream,account,scenario,scenario || '@example.test',now());
    IF scenario <> 'unsent' THEN
      INSERT INTO comms_conversations(id,organization_id,topic,updated_at) VALUES (convo,org,scenario,now());
      INSERT INTO comms_conversation_streams(conversation_id,stream_id) VALUES (convo,stream);
      INSERT INTO comms_messages(id,conversation_id,stream_id,client_request_id,provider_message_id,
          kind,body,occurred_at,delivery_state,delivered_at)
        VALUES (sent,convo,stream,send_key,CASE WHEN scenario <> 'uncertain' THEN scenario END,
          'outbound','reviewed','2026-02-01',CASE WHEN scenario = 'uncertain' THEN 'delivery_unknown'
            ELSE 'sent' END::"CommsDeliveryState",CASE WHEN scenario <> 'uncertain' THEN TIMESTAMP '2026-02-02' END);
      IF scenario = 'answered' THEN
        INSERT INTO comms_messages(id,conversation_id,stream_id,provider_message_id,kind,body,occurred_at,author_label)
          VALUES (md5('answer')::uuid,convo,stream,'answer','inbound','yes','2026-02-03','answered@example.test');
      END IF;
    END IF;
    INSERT INTO outbox_items(id,organization_id,team_id,request_id,endpoint_id,channel,recipient_address,
        recipient_name,reason,agent_body,body,updated_at,status,send_key,conversation_id,message_id)
      VALUES (md5(scenario || '-item')::uuid,org,team,request,account,'email',scenario || '@example.test',
        scenario,'fixture','rewritten','reviewed',now(),CASE WHEN scenario = 'unsent' THEN 'to_review' ELSE 'sent' END,
        CASE WHEN scenario <> 'unsent' THEN send_key END,CASE WHEN scenario <> 'unsent' THEN convo END,
        CASE WHEN scenario <> 'unsent' THEN sent END);
  END LOOP;
  account := md5('rollout-sms')::uuid;
  stream := md5('sms-stream')::uuid;
  convo := md5('sms-conversation')::uuid;
  sent := md5('sms-message')::uuid;
  send_key := md5('sms-key')::uuid;
  INSERT INTO comms_endpoints(id,organization_id,team_id,provider,external_account_id,label,address,updated_at)
    VALUES (account,org,team,'sms','sms','sms','+12025550111',now());
  INSERT INTO comms_streams(id,endpoint_id,external_stream_id,customer_address,updated_at)
    VALUES (stream,account,'+12025550123','+12025550123',now());
  INSERT INTO sms_businesses(id,organization_id,details,updated_at) VALUES (md5('business')::uuid,org,'{}',now());
  INSERT INTO sms_applications(id,business_id,country,requirements,fields,issues,updated_at)
    VALUES (md5('application')::uuid,md5('business')::uuid,'US','{}','{}','[]',now());
  INSERT INTO sms_numbers(id,organization_id,business_id,application_id,account_sid,number,country,name,updated_at)
    VALUES (md5('number')::uuid,org,md5('business')::uuid,md5('application')::uuid,'ACfixture','+12025550111','US','test',now());
  INSERT INTO sms_allocations(id,number_id,endpoint_id) VALUES (md5('allocation')::uuid,md5('number')::uuid,account);
  INSERT INTO comms_conversations(id,organization_id,topic,updated_at) VALUES (convo,org,'sms',now());
  INSERT INTO comms_conversation_streams(conversation_id,stream_id) VALUES (convo,stream);
  INSERT INTO comms_messages(id,conversation_id,stream_id,client_request_id,provider_message_id,kind,body,
      occurred_at,delivery_state,delivered_at)
    VALUES (sent,convo,stream,send_key,'SMsent','outbound','reviewed','2026-02-01','sent','2026-02-02');
  INSERT INTO outbox_items(id,organization_id,team_id,request_id,endpoint_id,channel,recipient_address,
      recipient_name,reason,agent_body,body,updated_at,status,send_key,conversation_id,message_id)
    VALUES (md5('sms-item')::uuid,org,team,request,account,'sms','+12025550123','sms','fixture',
      'rewritten','reviewed',now(),'sent',send_key,convo,sent);
  INSERT INTO comms_messages(id,conversation_id,stream_id,provider_message_id,kind,body,occurred_at)
    VALUES (md5('sms-answer')::uuid,convo,stream,'SMreceived','inbound','yes','2026-02-03');
  INSERT INTO sms_receipts(id,account_sid,message_sid,kind,fields,allocation_id,processed_at)
    VALUES (md5('sms-receipt')::uuid,'ACfixture','SMreceived','inbound',
      '{"From":"+12025550123","MessageSid":"SMreceived","AccountSid":"ACfixture"}',md5('allocation')::uuid,now());
END $fixture$;
