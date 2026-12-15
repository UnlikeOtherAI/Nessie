-- Run on the upgraded legacy fixture with psql -v ON_ERROR_STOP=1.
-- Each SELECT commits one batch, as in the operator CLI.
SELECT md5('rollout-team')::uuid AS team \gset
-- A provider acknowledgement raced ahead of the old item's relationship.
UPDATE comms_messages SET delivery_state = 'sent' WHERE id = md5('unanswered-message')::uuid;
-- An admission projection was installed before the older inbound was reconciled.
UPDATE comms_conversations SET awaiting_first_reply = true WHERE id = md5('answered-conversation')::uuid;
SELECT phase FROM sales_lifecycle_backfill_batch(:'team', 1);
DO $check$
BEGIN
  IF (SELECT count(*) FROM comms_streams WHERE endpoint_id IN (md5('rollout-account')::uuid,md5('rollout-sms')::uuid)
        AND sales_relationship_id IS NOT NULL) <> 1 THEN RAISE EXCEPTION 'Batch exceeded limit or lost a row'; END IF;
  BEGIN
    PERFORM sales_lifecycle_switch_reads(md5('rollout-team')::uuid,true,gen_random_uuid(),'fixture');
    RAISE EXCEPTION 'Premature enable' USING ERRCODE = 'check_violation';
  EXCEPTION WHEN raise_exception THEN NULL;
  END;
END $check$;

SELECT phase FROM sales_lifecycle_backfill_batch(:'team', 50);
SELECT phase FROM sales_lifecycle_backfill_batch(:'team', 50);
SELECT phase FROM sales_lifecycle_backfill_batch(:'team', 50);
INSERT INTO comms_messages(id,conversation_id,stream_id,provider_message_id,kind,body,occurred_at,
    author_label)
  VALUES (md5('late-answer')::uuid,md5('late-conversation')::uuid,md5('late-stream')::uuid,
    'late-answer','inbound','reply between passes','2026-02-04','late@example.test');
SELECT phase FROM sales_lifecycle_backfill_batch(:'team', 50);
SELECT phase FROM sales_lifecycle_backfill_batch(:'team', 50);
SELECT phase FROM sales_lifecycle_backfill_batch(:'team', 50);
DO $check$
DECLARE team uuid := md5('rollout-team')::uuid;
  token uuid;
BEGIN
  SELECT revision INTO STRICT token FROM sales_lifecycle_checkpoints WHERE team_id = team AND phase = 'complete';
  IF EXISTS (SELECT 1 FROM teams WHERE id = team AND sales_lifecycle_ready_at IS NOT NULL) THEN
    RAISE EXCEPTION 'Backfill enabled reads before verification'; END IF;
  PERFORM sales_lifecycle_switch_reads(team,true,token,'legacy fixture / sampled queue plans');
  IF NOT EXISTS (SELECT FROM teams WHERE id = team AND sales_lifecycle_ready_at IS NOT NULL) THEN
    RAISE EXCEPTION 'Enable did not switch reads'; END IF;
  PERFORM sales_lifecycle_switch_reads(team,false,NULL,NULL);
  BEGIN
    PERFORM sales_lifecycle_switch_reads(team,true,token,'stale verification');
    RAISE EXCEPTION 'Stale verification undid a rollback' USING ERRCODE = 'check_violation';
  EXCEPTION WHEN raise_exception THEN NULL;
  END;
  IF EXISTS (SELECT FROM teams WHERE id = team AND sales_lifecycle_ready_at IS NOT NULL) THEN
    RAISE EXCEPTION 'Rollback did not restore legacy reads'; END IF;
  IF (SELECT count(*) FROM outbox_items i JOIN sales_relationships r ON r.id = i.sales_relationship_id
      JOIN comms_streams s ON s.sales_relationship_id = r.id WHERE i.team_id = team
      AND i.content_version = 1 AND i.content_saved_at IS NULL AND i.body = 'reviewed'
      AND i.agent_body = 'rewritten' AND i.recipient_address = r.address AND i.revision = 0
      AND i.status = CASE WHEN r.address = 'unsent@example.test' THEN 'to_review' ELSE 'sent' END
      AND r.stage = CASE WHEN r.address IN ('uncertain@example.test','unsent@example.test')
          THEN 'uncontacted' ELSE 'cold' END) <> 6 THEN RAISE EXCEPTION 'Invalid legacy projection'; END IF;
  IF (SELECT count(*) FROM outbox_items WHERE team_id = team AND answered_by_message_id IS NOT NULL) <> 3
      OR NOT EXISTS (SELECT FROM outbox_items WHERE message_id = md5('sms-message')::uuid
        AND answered_by_message_id = md5('sms-answer')::uuid)
      OR NOT EXISTS (SELECT FROM outbox_items WHERE message_id = md5('late-message')::uuid
        AND answered_by_message_id = md5('late-answer')::uuid)
      OR NOT EXISTS (SELECT FROM outbox_items WHERE message_id = md5('answered-message')::uuid
        AND answered_by_message_id = md5('answer')::uuid)
      THEN RAISE EXCEPTION 'Incorrect wait settlement'; END IF;
  IF EXISTS (SELECT FROM comms_conversations WHERE organization_id = md5('rollout-org')::uuid
        AND awaiting_first_reply IS DISTINCT FROM (topic IN ('unanswered','uncertain'))) THEN
    RAISE EXCEPTION 'Incorrect admission'; END IF;
  IF EXISTS (SELECT FROM outbox_item_versions v JOIN outbox_items i ON v.item_id = i.id WHERE i.team_id = team) THEN
    RAISE EXCEPTION 'Fabricated old history'; END IF;
  IF (SELECT revision FROM sales_lifecycle_checkpoints WHERE team_id = team) <>
      (sales_lifecycle_backfill_batch(team,1)).revision THEN RAISE EXCEPTION 'Completed batch did work'; END IF;
END $check$;

-- An old application replica can commit behind both cursors. The normal
-- receipt trigger must reconcile it immediately, even after rollback.
INSERT INTO comms_messages(id,conversation_id,stream_id,provider_message_id,kind,body,occurred_at,author_label)
  VALUES (md5('post-scan')::uuid,md5('unanswered-conversation')::uuid,md5('unanswered-stream')::uuid,
    'post-scan','inbound','after rollout',clock_timestamp() AT TIME ZONE 'UTC','unanswered@example.test');
DO $check$
BEGIN
  IF NOT EXISTS (SELECT FROM outbox_items WHERE message_id = md5('unanswered-message')::uuid
    AND answered_by_message_id = md5('post-scan')::uuid) THEN RAISE EXCEPTION 'Old writer slipped behind cursor'; END IF;
END $check$;
