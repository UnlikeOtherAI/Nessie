-- Run in a rollback-only transaction. All rows belong to this fixture.
DO $journey$
DECLARE
  org uuid := gen_random_uuid(); proj uuid := gen_random_uuid(); team uuid := gen_random_uuid();
  other_team uuid := gen_random_uuid(); mail uuid := gen_random_uuid(); phone uuid := gen_random_uuid();
  other_mail uuid := gen_random_uuid(); person uuid := gen_random_uuid(); second uuid := gen_random_uuid();
  sender uuid := gen_random_uuid(); number_id uuid := gen_random_uuid(); stream uuid := gen_random_uuid();
  agent uuid := gen_random_uuid(); request_id uuid := gen_random_uuid(); draft uuid := gen_random_uuid();
  email_key text := 'buyer@example.test'; phone_key text := '+44111222333';
  pending uuid; canonical uuid; phone_stage uuid; previous_generation integer; affected integer;
BEGIN
  INSERT INTO organizations(id,updated_at) VALUES(org,now());
  INSERT INTO projects(id,name,organization_id,updated_at) VALUES(proj,'Relationship test',org,now());
  INSERT INTO teams(id,project_id,updated_at) VALUES(team,proj,now()),(other_team,proj,now());
  INSERT INTO comms_endpoints(id,organization_id,team_id,provider,external_account_id,label,address,updated_at)
    VALUES(mail,org,team,'email',mail::text,'Mail','test@example.test',now()),
    (phone,org,team,'sms',phone::text,'SMS','+44777777777',now()),
    (other_mail,org,other_team,'email',other_mail::text,'Mail','other@example.test',now());
  INSERT INTO agents(id,name,updated_at) VALUES(agent,'Test',now());
  INSERT INTO outbox_requests(id,organization_id,team_id,agent_id,title,updated_at)
    VALUES(request_id,org,team,agent,'Outreach',now());
  INSERT INTO outbox_items(id,organization_id,team_id,endpoint_id,request_id,channel,recipient_address,
    recipient_name,reason,agent_body,body,email_to,email_cc,updated_at)
    VALUES(draft,org,team,mail,request_id,'email','old@example.test','Test','Test','Hello','Hello',
      ' BUYER@example.test; second@example.test','cc@example.test',now())
    RETURNING sales_relationship_id INTO pending;
  IF pending IS NULL OR NOT sales_stage_is_visible(org,team,pending,ARRAY[mail]) THEN
    RAISE EXCEPTION 'missing primary-recipient stage'; END IF;
  IF sales_stage_is_visible(org,other_team,pending,ARRAY[mail]) OR sales_stage_is_visible(org,team,pending,NULL)
    OR sales_relationship_for(other_mail,email_key)=pending OR sales_relationship_for(phone,'invalid') IS NOT NULL
    OR sales_relationship_for(mail,repeat('a',321)) IS NOT NULL THEN RAISE EXCEPTION 'scope or key boundary'; END IF;
  INSERT INTO comms_contacts(id,organization_id,team_id,updated_at) VALUES(person,org,team,now()),(second,org,team,now());
  INSERT INTO comms_contact_identities(id,organization_id,team_id,contact_id,provider,sender_key,first_seen_at,last_seen_at)
    VALUES(sender,org,team,person,'email',email_key,now(),now()),
    (number_id,org,team,second,'sms',phone_key,now(),now());
  SELECT sales_relationship_id INTO canonical FROM outbox_items WHERE id=draft;
  IF canonical IS NULL OR canonical=pending OR NOT EXISTS (SELECT FROM sales_relationships WHERE id=canonical AND contact_id=person)
    THEN RAISE EXCEPTION 'intake did not bind existing draft'; END IF;
  INSERT INTO comms_streams(id,endpoint_id,external_stream_id,identity_id,customer_address,updated_at)
    VALUES(stream,phone,stream::text,number_id,phone_key,now()) RETURNING sales_relationship_id INTO phone_stage;
  UPDATE comms_contact_identities SET contact_id=person WHERE id=number_id;
  IF (SELECT sales_relationship_id FROM comms_streams WHERE id=stream) IS DISTINCT FROM canonical
    OR NOT EXISTS(SELECT FROM sales_relationship_moves WHERE team_id=team AND previous_id=phone_stage AND relationship_id=canonical)
    THEN RAISE EXCEPTION 'merge did not move stream and audit source'; END IF;
  UPDATE sales_relationships SET stage='prospect',stage_confirmed=true WHERE id=canonical RETURNING generation INTO previous_generation;
  UPDATE outbox_items SET sales_source_id=NULL WHERE id=draft;
  UPDATE comms_streams SET sales_source_id=NULL WHERE id=stream;
  UPDATE outbox_items i SET (sales_source_id,sales_relationship_id)=(
    SELECT source.id,source.relationship_id FROM sales_item_source(i) source) WHERE i.id=draft;
  UPDATE comms_streams s SET (sales_source_id,sales_relationship_id)=(
    SELECT source.id,source.relationship_id FROM sales_stream_source(s) source) WHERE s.id=stream;
  IF NOT EXISTS(SELECT FROM outbox_items WHERE id=draft AND sales_source_id IS NOT NULL AND sales_relationship_id=canonical)
    OR NOT EXISTS(SELECT FROM comms_streams WHERE id=stream AND sales_source_id IS NOT NULL AND sales_relationship_id=canonical)
    OR NOT EXISTS(SELECT FROM sales_relationships WHERE id=canonical AND stage='prospect' AND stage_confirmed AND generation=previous_generation)
    THEN RAISE EXCEPTION 'legacy source repair disturbed confirmed judgment'; END IF;
  IF sales_stage_is_visible(org,team,canonical,ARRAY[mail]) OR NOT sales_stage_is_visible(org,team,canonical,ARRAY[mail,phone])
    THEN RAISE EXCEPTION 'visibility must cover both channels'; END IF;
  UPDATE comms_contact_identities SET contact_id=second WHERE id=number_id;
  UPDATE sales_relationships SET stage='client',stage_confirmed=true WHERE id=canonical AND generation=previous_generation;
  GET DIAGNOSTICS affected=ROW_COUNT;
  IF affected<>0 OR sales_stage_is_visible(org,team,canonical,ARRAY[mail,phone])
    OR (SELECT sales_relationship_id FROM comms_streams WHERE id=stream) IS DISTINCT FROM phone_stage
    THEN RAISE EXCEPTION 'split applied stale judgement'; END IF;
  UPDATE sales_relationships SET stage='prospect',stage_confirmed=true WHERE id=canonical;
  INSERT INTO sales_relationship_evidence_endpoints VALUES(canonical,phone);
  DELETE FROM sales_relationship_evidence_endpoints WHERE relationship_id=canonical AND endpoint_id=phone;
  IF sales_stage_is_visible(org,team,canonical,ARRAY[mail]) THEN RAISE EXCEPTION 'removed proof exposed private mark'; END IF;
  SELECT generation INTO previous_generation FROM sales_relationships WHERE id=canonical;
  INSERT INTO comms_contact_identity_assignments(id,identity_id,request_id,source_contact_id,result_contact_id,result_revision,actor_user_id)
    VALUES(gen_random_uuid(),sender,gen_random_uuid(),person,person,1,gen_random_uuid());
  IF (SELECT generation FROM sales_relationships WHERE id=canonical)<=previous_generation THEN
    RAISE EXCEPTION 'assignment did not invalidate generation'; END IF;
  INSERT INTO comms_crm_authorities(id,organization_id,team_id,provider,connection_ref,updated_at)
    VALUES(gen_random_uuid(),org,team,'deepcrm',gen_random_uuid()::text,now());
  SELECT generation INTO previous_generation FROM sales_relationships WHERE id=canonical;
  INSERT INTO comms_contact_record_links(id,contact_id,authority_id,record_type,provider_record_id,source)
    SELECT gen_random_uuid(),person,id,'person','fixture','manual' FROM comms_crm_authorities WHERE team_id=team;
  IF (SELECT generation FROM sales_relationships WHERE id=canonical)<=previous_generation THEN
    RAISE EXCEPTION 'record link did not advance generation'; END IF;
  UPDATE sales_relationships SET stage='client',stage_confirmed=true WHERE id=canonical;
  DELETE FROM sales_relationship_evidence_endpoints WHERE endpoint_id=mail AND relationship_id=canonical;
  IF sales_stage_is_visible(org,team,canonical,ARRAY[mail,phone])
    OR NOT EXISTS(SELECT FROM sales_relationship_evidence_endpoints WHERE relationship_id=canonical AND endpoint_id=mail)
    THEN RAISE EXCEPTION 'live source lost its permanent proof requirement'; END IF;
  UPDATE outbox_items SET email_sender_endpoint_id=other_mail WHERE id=draft;
  IF (SELECT sales_relationship_id FROM outbox_items WHERE id=draft) IS NOT NULL THEN RAISE EXCEPTION 'foreign mailbox attached'; END IF;
  UPDATE comms_streams SET identity_id=sender WHERE id=stream;
  IF (SELECT sales_relationship_id FROM comms_streams WHERE id=stream) IS NOT NULL THEN RAISE EXCEPTION 'foreign provider attached'; END IF;
  UPDATE outbox_items SET email_sender_endpoint_id=NULL WHERE id=draft;
  UPDATE comms_streams SET identity_id=number_id WHERE id=stream;
  UPDATE comms_contact_identities SET contact_id=person WHERE id=number_id;
  UPDATE sales_relationships SET stage='client',stage_confirmed=true WHERE id=canonical;
  DELETE FROM comms_endpoints WHERE id=mail;
  IF (SELECT sales_relationship_id FROM comms_streams WHERE id=stream) IS DISTINCT FROM canonical
    OR (SELECT endpoint_id FROM sales_relationships WHERE id=canonical) IS DISTINCT FROM phone
    OR sales_stage_is_visible(org,team,canonical,ARRAY[phone])
    THEN RAISE EXCEPTION 'retiring home mailbox lost surviving phone or revealed prior mark'; END IF;
  UPDATE comms_endpoints SET team_id=other_team WHERE id=phone;
  IF (SELECT sales_relationship_id FROM comms_streams WHERE id=stream) IS NOT NULL
    OR sales_stage_is_visible(org,other_team,canonical,ARRAY[phone])
    THEN RAISE EXCEPTION 'endpoint transfer carried an old-team identity'; END IF;
END $journey$;
