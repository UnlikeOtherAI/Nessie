ALTER TABLE teams ADD COLUMN sales_lifecycle_ready_at TIMESTAMP(3);

CREATE TABLE sales_lifecycle_checkpoints (
  team_id UUID PRIMARY KEY REFERENCES teams(id) ON DELETE CASCADE,
  pass INTEGER NOT NULL DEFAULT 1 CHECK (pass IN (1,2)),
  phase TEXT NOT NULL DEFAULT 'start' CHECK (phase IN ('start','streams','items','receipts','complete')),
  endpoint_cursor UUID, row_cursor UUID,
  endpoint_high UUID, stream_high UUID, item_high UUID, receipt_cursor UUID,
  receipt_endpoint_high UUID, receipt_stream_high UUID, receipt_high UUID,
  revision UUID NOT NULL DEFAULT gen_random_uuid(),
  verification TEXT
);

-- Old replicas can commit behind either high-water cursor. Derive the same
-- evidence for those inserts and for old rows without invoking provider intake.
CREATE FUNCTION sales_legacy_receipt(m comms_messages, account UUID, channel TEXT)
RETURNS comms_messages LANGUAGE plpgsql AS $$
DECLARE sender TEXT;
BEGIN
  IF m.kind <> 'inbound' OR m.sales_inbound_kind IS NOT NULL OR m.provider_message_id IS NULL
      OR m.provider_deleted_at IS NOT NULL THEN RETURN m; END IF;
  IF channel = 'email' AND m.no_reply_needed_at IS NULL
      AND m.author_label ~ '^[^[:space:]<>,;@]+@[^[:space:]<>,;@]+$' THEN
    sender := lower(trim(m.author_label));
    SELECT rfc_message_id INTO m.sales_in_reply_to FROM comms_messages WHERE id = m.reply_to_message_id
      AND stream_id = m.stream_id AND conversation_id = m.conversation_id AND kind = 'outbound';
  ELSIF channel = 'sms' THEN
    -- The receipt's transaction sets processed_at after the message insert.
    SELECT r.fields->>'From' INTO sender FROM sms_allocations a JOIN sms_numbers n ON n.id = a.number_id
      JOIN sms_receipts r ON r.allocation_id = a.id AND r.account_sid = n.account_sid
      WHERE a.endpoint_id = account AND r.message_sid = m.provider_message_id AND r.kind = 'inbound'
        AND r.fields->>'MessageSid' = r.message_sid AND r.fields->>'AccountSid' = r.account_sid
        AND r.fields->>'From' ~ '^\+[1-9][0-9]{1,14}$';
  END IF;
  IF sender IS NOT NULL THEN
    m.sales_inbound_kind := 'customer';
    m.sales_participant := sender;
    IF channel = 'sms' OR m.imported_at IS NULL THEN m.sales_transport_at := m.occurred_at; END IF;
  END IF;
  RETURN m;
END $$;

CREATE FUNCTION sales_legacy_inbound_insert() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE account UUID; channel TEXT;
BEGIN
  SELECT e.id,e.provider::text INTO account,channel FROM comms_streams s JOIN comms_endpoints e ON e.id = s.endpoint_id
    WHERE s.id = NEW.stream_id;
  RETURN sales_legacy_receipt(NEW,account,channel);
END $$;
CREATE TRIGGER sales_compat_inbound BEFORE INSERT ON comms_messages FOR EACH ROW
  WHEN (NEW.kind = 'inbound' AND NEW.sales_inbound_kind IS NULL AND NEW.provider_message_id IS NOT NULL)
  EXECUTE FUNCTION sales_legacy_inbound_insert();

-- One call is one transaction. Live triggers already cover inserts and mutations
-- behind a keyset cursor. A second, fresh high-water pass reconciles settlement
-- that raced the initial attachment of a relationship.
CREATE FUNCTION sales_lifecycle_backfill_batch(target_team UUID, batch_size INTEGER)
RETURNS sales_lifecycle_checkpoints LANGUAGE plpgsql AS $$
DECLARE
  checkpoint sales_lifecycle_checkpoints;
  source RECORD;
  processed INTEGER := 0;
  delivered RECORD;
  binding sales_relationship_sources;
  receipt comms_messages;
BEGIN
  IF batch_size IS NULL OR batch_size NOT BETWEEN 1 AND 500 THEN
    RAISE EXCEPTION 'Batch size must be between 1 and 500';
  END IF;
  INSERT INTO sales_lifecycle_checkpoints(team_id) VALUES (target_team) ON CONFLICT DO NOTHING;
  SELECT * INTO STRICT checkpoint FROM sales_lifecycle_checkpoints WHERE team_id = target_team FOR UPDATE;
  IF checkpoint.phase = 'complete' THEN RETURN checkpoint; END IF;
  IF checkpoint.phase = 'start' THEN
    SELECT e.id, s.id INTO checkpoint.endpoint_high, checkpoint.stream_high
      FROM comms_endpoints e JOIN comms_streams s ON s.endpoint_id = e.id
      WHERE e.team_id = target_team ORDER BY e.id DESC, s.id DESC LIMIT 1;
    SELECT id INTO checkpoint.item_high FROM outbox_items
      WHERE team_id = target_team ORDER BY id DESC LIMIT 1;
    SELECT e.id, s.id, m.id INTO checkpoint.receipt_endpoint_high, checkpoint.receipt_stream_high, checkpoint.receipt_high
      FROM comms_endpoints e JOIN comms_streams s ON s.endpoint_id = e.id
      JOIN comms_messages m ON m.stream_id = s.id AND m.kind = 'inbound'
      WHERE e.team_id = target_team ORDER BY e.id DESC, s.id DESC, m.id DESC LIMIT 1;
    checkpoint.phase := 'streams';
  END IF;
  IF checkpoint.phase = 'streams' THEN
    FOR source IN
      SELECT s FROM comms_endpoints e JOIN comms_streams s ON s.endpoint_id = e.id
      WHERE e.team_id = target_team AND (s.endpoint_id, s.id) <= (checkpoint.endpoint_high, checkpoint.stream_high)
        AND (checkpoint.row_cursor IS NULL OR (s.endpoint_id, s.id) > (checkpoint.endpoint_cursor, checkpoint.row_cursor))
      ORDER BY e.id, s.id LIMIT batch_size FOR UPDATE OF s NOWAIT
    LOOP
      IF (source.s).sales_source_id IS NULL THEN
        binding := sales_stream_source(source.s);
        UPDATE comms_streams SET sales_source_id = binding.id, sales_relationship_id = binding.relationship_id
          WHERE id = (source.s).id AND binding.id IS NOT NULL AND sales_source_id IS NULL;
      END IF;
      checkpoint.endpoint_cursor := (source.s).endpoint_id;
      checkpoint.row_cursor := (source.s).id;
      processed := processed + 1;
    END LOOP;
    IF processed < batch_size THEN
      checkpoint.phase := 'items';
      checkpoint.row_cursor := NULL;
      checkpoint.endpoint_cursor := NULL;
    END IF;
  ELSIF checkpoint.phase = 'items' THEN
    FOR source IN
      SELECT i FROM outbox_items i WHERE team_id = target_team AND id <= checkpoint.item_high
        AND (checkpoint.row_cursor IS NULL OR id > checkpoint.row_cursor)
      ORDER BY id LIMIT batch_size FOR UPDATE NOWAIT
    LOOP
      IF (source.i).sales_source_id IS NULL THEN
        binding := sales_item_source(source.i);
        UPDATE outbox_items SET sales_source_id = binding.id, sales_relationship_id = binding.relationship_id
          WHERE id = (source.i).id AND binding.id IS NOT NULL AND sales_source_id IS NULL;
      END IF;
      IF (source.i).send_key IS NOT NULL AND (source.i).status IN ('sending','sent') THEN
        SELECT m.id, m.conversation_id, lower(trim(s.customer_address)) AS participant,
            COALESCE(m.delivered_at, m.read_at) AS confirmed_at,
            m.sales_transport_at, m.sales_participant, m.delivery_state, m.provider_message_id INTO delivered FROM comms_messages m
          JOIN comms_streams s ON s.id = m.stream_id JOIN comms_endpoints e ON e.id = s.endpoint_id
          WHERE e.team_id = target_team AND e.organization_id = (source.i).organization_id AND m.kind = 'outbound'
            AND e.id = COALESCE((source.i).email_sender_endpoint_id, (source.i).endpoint_id)
            AND e.provider::text = (source.i).channel AND m.client_request_id = (source.i).send_key
            AND ((source.i).message_id IS NULL OR (source.i).message_id = m.id);
        IF FOUND THEN
          -- Serialize the membership test with live admission. Hide only a
          -- proven Outbox-origin thread. Old inbound mail lacking classification
          -- remains visible and existing admitted conversations stay admitted.
          PERFORM id FROM comms_conversations WHERE id = delivered.conversation_id FOR UPDATE NOWAIT;
          IF delivered.id = (SELECT id FROM comms_messages WHERE conversation_id = delivered.conversation_id
                  ORDER BY occurred_at, id LIMIT 1)
              AND NOT EXISTS (SELECT 1 FROM comms_messages WHERE conversation_id = delivered.conversation_id
                  AND kind = 'inbound' AND sales_inbound_kind IS DISTINCT FROM 'system') THEN
            UPDATE comms_conversations SET awaiting_first_reply = true
              WHERE id = delivered.conversation_id AND NOT awaiting_first_reply;
          END IF;
          -- A provider id and verified sent state establish contact. Without
          -- a provider timestamp only *now* is a provable upper bound. Neither
          -- the item settlement time nor the local dispatch time establishes order.
          IF delivered.delivery_state = 'sent' AND delivered.provider_message_id IS NOT NULL
              AND delivered.sales_transport_at IS NULL THEN
            UPDATE comms_messages SET sales_participant = COALESCE(sales_participant, delivered.participant),
              sales_transport_at = COALESCE(delivered.confirmed_at, clock_timestamp() AT TIME ZONE 'UTC')
              WHERE id = delivered.id AND sales_transport_at IS NULL;
          ELSE
            UPDATE comms_messages SET sales_participant = delivered.participant
              WHERE id = delivered.id AND sales_participant IS NULL;
            -- A live acknowledgement can arrive while the old item still
            -- lacks a binding. The receipt hook could not advance any stage.
            IF (source.i).sales_source_id IS NULL AND delivered.sales_transport_at IS NOT NULL
                AND delivered.delivery_state = 'sent' AND delivered.provider_message_id IS NOT NULL
                AND binding.address = COALESCE(delivered.sales_participant, delivered.participant) THEN
              UPDATE sales_relationships SET stage = 'cold', generation = generation + 1, evaluate_after = CURRENT_TIMESTAMP
                WHERE team_id = target_team AND id = binding.relationship_id AND stage = 'uncontacted'
                  AND stage_confirmed AND evaluated_generation = 0;
            END IF;
          END IF;
          PERFORM reconcile_outbox_reply(delivered.id);
        END IF;
      END IF;
      checkpoint.row_cursor := (source.i).id;
      processed := processed + 1;
    END LOOP;
    IF processed < batch_size THEN
      checkpoint.phase := 'receipts';
      checkpoint.row_cursor := NULL;
    END IF;
  ELSE
    -- Iterate canonical inbounds in bounded pages. Only authenticated SMS
    -- receipts or persisted, eligible mailbox sync with a sender can populate
    -- missing evidence. Imported email lacks a proved transport timestamp.
    FOR source IN
      SELECT e.id AS endpoint, s.id AS stream, m.id, e.provider, m.provider_message_id,
          m.conversation_id, m.sales_inbound_kind, m.provider_deleted_at
        FROM comms_endpoints e JOIN comms_streams s ON s.endpoint_id = e.id
        JOIN comms_messages m ON m.stream_id = s.id AND m.kind = 'inbound'
        WHERE e.team_id = target_team AND (e.id,s.id,m.id) <=
            (checkpoint.receipt_endpoint_high,checkpoint.receipt_stream_high,checkpoint.receipt_high)
          AND (checkpoint.receipt_cursor IS NULL OR (e.id,s.id,m.id) >
            (checkpoint.endpoint_cursor,checkpoint.row_cursor,checkpoint.receipt_cursor))
        ORDER BY e.id,s.id,m.id LIMIT batch_size FOR UPDATE OF m NOWAIT
    LOOP
      IF source.sales_inbound_kind IS NULL AND source.provider_message_id IS NOT NULL AND source.provider_deleted_at IS NULL THEN
        PERFORM id FROM comms_conversations WHERE id = source.conversation_id FOR UPDATE NOWAIT;
        SELECT proof.* INTO receipt FROM comms_messages m
          CROSS JOIN LATERAL sales_legacy_receipt(m,source.endpoint,source.provider::text) proof WHERE m.id = source.id;
        IF receipt.sales_inbound_kind = 'customer' THEN
          UPDATE comms_messages SET sales_inbound_kind = receipt.sales_inbound_kind, sales_participant = receipt.sales_participant,
            sales_transport_at = receipt.sales_transport_at, sales_in_reply_to = receipt.sales_in_reply_to
            WHERE id = receipt.id AND sales_inbound_kind IS NULL;
          UPDATE comms_conversations SET awaiting_first_reply = false WHERE id = receipt.conversation_id AND awaiting_first_reply;
          PERFORM sales_match_receipt(receipt);
        END IF;
      ELSIF source.sales_inbound_kind = 'customer' AND source.provider_message_id IS NOT NULL
          AND source.provider_deleted_at IS NULL THEN
        UPDATE comms_conversations SET awaiting_first_reply = false WHERE id = source.conversation_id AND awaiting_first_reply;
      END IF;
      checkpoint.endpoint_cursor := source.endpoint;
      checkpoint.row_cursor := source.stream;
      checkpoint.receipt_cursor := source.id;
      processed := processed + 1;
    END LOOP;
    IF processed < batch_size THEN
      checkpoint.endpoint_cursor := NULL;
      checkpoint.row_cursor := NULL;
      checkpoint.receipt_cursor := NULL;
      IF checkpoint.pass = 1 THEN
        checkpoint.pass := 2;
        checkpoint.phase := 'start';
      ELSE
        checkpoint.phase := 'complete';
      END IF;
    END IF;
  END IF;
  UPDATE sales_lifecycle_checkpoints SET pass = checkpoint.pass, phase = checkpoint.phase,
    row_cursor = checkpoint.row_cursor, endpoint_cursor = checkpoint.endpoint_cursor,
    receipt_cursor = checkpoint.receipt_cursor,
    receipt_endpoint_high = checkpoint.receipt_endpoint_high, receipt_stream_high = checkpoint.receipt_stream_high,
    receipt_high = checkpoint.receipt_high,
    endpoint_high = checkpoint.endpoint_high, stream_high = checkpoint.stream_high, item_high = checkpoint.item_high,
    revision = gen_random_uuid() WHERE team_id = target_team RETURNING * INTO checkpoint;
  RETURN checkpoint;
END $$;

-- Require the revision observed after shadow and performance verification.
-- A rollback invalidates outstanding enable commands, even if repeated.
CREATE FUNCTION sales_lifecycle_switch_reads(target_team UUID, enable_reads BOOLEAN, expected_revision UUID, evidence TEXT)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE checkpoint sales_lifecycle_checkpoints;
BEGIN
  IF enable_reads IS NULL THEN RAISE EXCEPTION 'Missing read mode'; END IF;
  INSERT INTO sales_lifecycle_checkpoints(team_id) VALUES (target_team) ON CONFLICT DO NOTHING;
  SELECT * INTO STRICT checkpoint FROM sales_lifecycle_checkpoints WHERE team_id = target_team FOR UPDATE;
  IF enable_reads AND (checkpoint.phase <> 'complete' OR checkpoint.revision IS DISTINCT FROM expected_revision
      OR nullif(trim(evidence),'') IS NULL OR length(evidence) > 1000) THEN
    RAISE EXCEPTION 'Enable requires completed reconciliation, its current revision and a verification reference';
  END IF;
  UPDATE teams SET sales_lifecycle_ready_at = CASE WHEN enable_reads THEN COALESCE(sales_lifecycle_ready_at, CURRENT_TIMESTAMP) END
    WHERE id = target_team;
  UPDATE sales_lifecycle_checkpoints SET revision = gen_random_uuid(),
    verification = CASE WHEN enable_reads THEN evidence ELSE verification END WHERE team_id = target_team;
END $$;

-- Existing teams keep their explicit reconciliation fence. A team created after
-- the receipt and relationship triggers are installed has no legacy mail to scan.
ALTER TABLE teams ALTER COLUMN sales_lifecycle_ready_at SET DEFAULT CURRENT_TIMESTAMP;
