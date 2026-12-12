-- Run with psql -v ON_ERROR_STOP=1 only on a disposable, fully migrated database.
-- The name guard and unique fixture IDs prevent accidental reuse of a live team.
DO $$ BEGIN
  IF current_database() !~ '^lifecycle_perf_[a-z0-9]+$' THEN
    RAISE EXCEPTION 'Use a separate lifecycle_perf_ database';
  END IF;
END $$;
\timing on
SELECT md5('queue-bench-org')::uuid AS org, md5('queue-bench-team')::uuid AS team,
  md5('queue-bench-project')::uuid AS project, md5('queue-bench-agent')::uuid AS agent,
  md5('queue-bench-request')::uuid AS request \gset
INSERT INTO organizations(id,updated_at) VALUES (:'org',now());
INSERT INTO projects(id,organization_id,name,updated_at) VALUES (:'project',:'org','Lifecycle benchmark',now());
INSERT INTO teams(id,project_id,updated_at) VALUES (:'team',:'project',now());
INSERT INTO agents(id,name,updated_at) VALUES (:'agent','Bench',now());
INSERT INTO outbox_requests(id,organization_id,team_id,agent_id,title,updated_at)
  VALUES (:'request',:'org',:'team',:'agent','Benchmark',now());
INSERT INTO comms_endpoints(id,organization_id,team_id,provider,external_account_id,label,address,updated_at)
  SELECT md5('bench-endpoint-'||n)::uuid,:'org',:'team','email','bench-'||n,'Bench '||n,
    'bench-'||n||'@example.test',now() FROM generate_series(0,19) n;
CREATE TEMP TABLE bench_people AS SELECT n,md5('bench-thread-'||n)::uuid AS convo,
  md5('bench-stream-'||n)::uuid AS stream,md5('bench-endpoint-'||(n%20))::uuid AS endpoint,
  'contact-'||n||'@example.test' AS address FROM generate_series(1,4000) n;
INSERT INTO comms_conversations(id,organization_id,topic,updated_at)
  SELECT convo,:'org','Conversation '||n,now() FROM bench_people;
INSERT INTO comms_streams(id,endpoint_id,external_stream_id,customer_address,updated_at)
  SELECT stream,endpoint,'stream-'||n,address,now() FROM bench_people;
INSERT INTO comms_conversation_streams(conversation_id,stream_id) SELECT convo,stream FROM bench_people;
-- Load archived correspondence through the normal constraints, outside the active send pipeline.
INSERT INTO comms_messages(id,conversation_id,stream_id,kind,body,occurred_at,delivery_state)
  SELECT md5('bench-msg-'||p.n||'-'||seq)::uuid,p.convo,p.stream,'outbound','Archived correspondence',
    timestamp '2025-01-01' + seq * interval '1 day','sent' FROM bench_people p CROSS JOIN generate_series(1,250) seq;
INSERT INTO outbox_items(id,organization_id,team_id,request_id,endpoint_id,channel,recipient_address,
    recipient_name,reason,agent_body,body,intent_id,created_at,updated_at)
  SELECT md5('bench-item-'||p.n||'-'||seq)::uuid,:'org',:'team',:'request',p.endpoint,'email',p.address,
    p.address,'Requested follow-up','Hello','Hello',p.n||'-'||seq,
    timestamp '2026-02-01' + seq * interval '1 minute',now() FROM bench_people p CROSS JOIN generate_series(1,25) seq;
-- Keep Inbox lifecycle enabled by a sent Outbox item on a channel visible to the benchmark reader.
UPDATE outbox_items SET status='sent',sent_at=now(),send_key=md5('bench-send')::uuid
  WHERE id=md5('bench-item-20-1')::uuid;
UPDATE sales_relationships r SET stage=CASE WHEN p.n%499=0 THEN 'prospect' ELSE 'cold' END
  FROM bench_people p WHERE r.team_id=:'team' AND r.address=p.address;
ANALYZE sales_relationships;
ANALYZE sales_relationship_sources;
ANALYZE sales_relationship_evidence_endpoints;
ANALYZE outbox_items;
ANALYZE comms_conversations;
ANALYZE comms_conversation_streams;
ANALYZE comms_messages;
ANALYZE comms_endpoints;
ANALYZE comms_streams;
