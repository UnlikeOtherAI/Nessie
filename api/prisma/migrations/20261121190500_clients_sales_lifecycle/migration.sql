ALTER TABLE teams ADD COLUMN sales_stages JSONB, ADD COLUMN sales_rules_version INTEGER NOT NULL DEFAULT 0;
CREATE TABLE sales_relationships (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  team_id UUID NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  endpoint_id UUID NOT NULL REFERENCES comms_endpoints(id) ON DELETE CASCADE,
  address TEXT NOT NULL,
  stage TEXT NOT NULL DEFAULT 'uncontacted',
  generation INTEGER NOT NULL DEFAULT 1,
  evaluated_generation INTEGER NOT NULL DEFAULT 0,
  evaluated_rules_version INTEGER,
  evaluate_after TIMESTAMP(3) DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (team_id, endpoint_id, address)
);
CREATE INDEX sales_relationships_team_id_stage_id_idx ON sales_relationships(team_id, stage, id);
CREATE INDEX sales_relationships_evaluate_after_id_idx ON sales_relationships(evaluate_after, id);
ALTER TABLE outbox_items ADD COLUMN sales_relationship_id UUID REFERENCES sales_relationships(id) ON DELETE SET NULL,
  ADD COLUMN answered_by_message_id UUID;
ALTER TABLE comms_streams ADD COLUMN sales_relationship_id UUID REFERENCES sales_relationships(id) ON DELETE SET NULL;
ALTER TABLE comms_conversations ADD COLUMN awaiting_first_reply BOOLEAN NOT NULL DEFAULT false;
CREATE INDEX outbox_relationship_status_idx ON outbox_items(sales_relationship_id, status, created_at, id);
CREATE INDEX comms_streams_sales_relationship_id_idx ON comms_streams(sales_relationship_id);
CREATE INDEX outbox_waiting_for_reply_idx ON outbox_items(conversation_id, message_id)
  WHERE answered_by_message_id IS NULL AND status = 'sent';

CREATE FUNCTION sales_relationship_for(account UUID, recipient TEXT) RETURNS UUID LANGUAGE plpgsql AS $$
DECLARE relationship UUID; selected_team UUID; participant TEXT := lower(trim(recipient));
BEGIN
  SELECT team_id INTO selected_team FROM comms_endpoints WHERE id = account;
  IF selected_team IS NULL OR participant IS NULL OR participant = '' THEN RETURN NULL; END IF;
  SELECT id INTO relationship FROM sales_relationships WHERE team_id = selected_team AND endpoint_id = account AND address = participant;
  IF FOUND THEN RETURN relationship; END IF;
  INSERT INTO sales_relationships(team_id, endpoint_id, address) VALUES (selected_team, account, participant)
    ON CONFLICT (team_id, endpoint_id, address) DO UPDATE SET address = EXCLUDED.address RETURNING id INTO relationship;
  RETURN relationship;
END $$;

CREATE FUNCTION attach_sales_relationship() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_TABLE_NAME = 'outbox_items' THEN
    NEW.sales_relationship_id := sales_relationship_for(COALESCE(NEW.email_sender_endpoint_id, NEW.endpoint_id),
      split_part(replace(COALESCE(NEW.email_to, NEW.recipient_address), ';', ','), ',', 1));
  ELSE
    NEW.sales_relationship_id := sales_relationship_for(NEW.endpoint_id, NEW.customer_address);
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER outbox_sales_relationship BEFORE INSERT OR UPDATE OF email_to, email_sender_endpoint_id, recipient_address, endpoint_id
  ON outbox_items FOR EACH ROW EXECUTE FUNCTION attach_sales_relationship();
CREATE TRIGGER stream_sales_relationship BEFORE INSERT OR UPDATE OF customer_address, endpoint_id
  ON comms_streams FOR EACH ROW EXECUTE FUNCTION attach_sales_relationship();

-- Only authenticated channel intake sets the inbound type and transport time.
-- For outgoing messages transport time is the provider's creation time or,
-- when unavailable, the first observed acknowledgement (a conservative upper bound).
ALTER TABLE comms_messages
  ADD COLUMN sales_inbound_kind TEXT CHECK (sales_inbound_kind IN ('customer', 'system')),
  ADD COLUMN sales_participant TEXT,
  ADD COLUMN sales_transport_at TIMESTAMP(3),
  ADD COLUMN sales_in_reply_to TEXT,
  ADD COLUMN sales_references TEXT[] NOT NULL DEFAULT '{}',
  ADD COLUMN sales_reply_target_id UUID;
CREATE UNIQUE INDEX comms_messages_sales_reply_target_id_key ON comms_messages(sales_reply_target_id);
CREATE INDEX sales_stream_outbound_idx ON comms_messages(stream_id, rfc_message_id)
  WHERE kind = 'outbound';
CREATE INDEX sales_receipt_reconciliation_idx ON comms_messages(stream_id, sales_transport_at)
  WHERE sales_inbound_kind = 'customer' AND sales_reply_target_id IS NULL;

CREATE FUNCTION sales_addressed(m comms_messages, sender TEXT) RETURNS BOOLEAN
LANGUAGE sql IMMUTABLE AS $$
  SELECT sender <> '' AND (lower(trim(m.sales_participant)) = sender OR EXISTS (
    SELECT 1 FROM unnest(m.additional_to_addresses) a WHERE lower(trim(a)) = sender
  ) OR EXISTS (
    SELECT 1 FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(m.cc_addresses) = 'array'
      THEN m.cc_addresses ELSE '[]'::jsonb END) a WHERE lower(trim(a)) = sender
  ))
$$;

CREATE FUNCTION sales_inbound_parent() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  SELECT (array_agg(m.id))[1] INTO NEW.reply_to_message_id FROM comms_messages m
    WHERE m.kind = 'outbound' AND m.rfc_message_id = NEW.sales_in_reply_to AND m.stream_id = NEW.stream_id
      AND m.conversation_id = NEW.conversation_id AND sales_addressed(m, NEW.sales_participant)
    HAVING count(*) = 1;
  RETURN NEW;
END $$;
CREATE TRIGGER sales_inbound_parent BEFORE INSERT ON comms_messages FOR EACH ROW
  WHEN (NEW.sales_inbound_kind = 'customer' AND NEW.sales_in_reply_to IS NOT NULL)
  EXECUTE FUNCTION sales_inbound_parent();

CREATE FUNCTION sales_outbound_facts() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT lower(trim(customer_address)) INTO NEW.sales_participant FROM comms_streams WHERE id = NEW.stream_id;
  END IF;
  IF NEW.sales_transport_at IS NULL AND NEW.delivery_state = 'sent' AND NEW.provider_message_id IS NOT NULL THEN
    NEW.sales_transport_at := clock_timestamp() AT TIME ZONE 'UTC';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER sales_outbound_facts BEFORE INSERT OR UPDATE OF delivery_state, provider_message_id ON comms_messages
  FOR EACH ROW WHEN (NEW.kind = 'outbound' AND NEW.client_request_id IS NOT NULL) EXECUTE FUNCTION sales_outbound_facts();

-- Both intake and provider callbacks hold the conversation lock. Direct references
-- are causal even when a mailbox clock disagrees. Time-only matching needs an
-- earlier acknowledged send and provider inbound time. Never use item.sent_at.
CREATE FUNCTION sales_match_receipt(receipt comms_messages) RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE selected UUID; target_item UUID; selected_relationship UUID; matched_primary BOOLEAN;
BEGIN
  IF receipt.sales_reply_target_id IS NOT NULL OR receipt.sales_inbound_kind IS DISTINCT FROM 'customer'
     OR receipt.kind <> 'inbound' OR receipt.provider_deleted_at IS NOT NULL
     OR receipt.provider_message_id IS NULL OR receipt.sales_participant IS NULL THEN RETURN; END IF;

  WITH candidates AS (
    SELECT m.id, i.id AS item, i.sales_relationship_id AS relationship,
      m.sales_participant = receipt.sales_participant AS is_primary, m.sales_transport_at, coalesce(m.dispatched_at, m.sales_transport_at) AS send_order,
      CASE
        WHEN receipt.sales_in_reply_to = m.rfc_message_id THEN 1
        WHEN m.rfc_message_id = ANY(receipt.sales_references) AND NOT EXISTS (
          SELECT 1 FROM comms_messages parent WHERE parent.stream_id = receipt.stream_id
            AND parent.conversation_id = receipt.conversation_id AND parent.kind = 'outbound'
            AND parent.rfc_message_id = receipt.sales_in_reply_to
        ) THEN 2
        WHEN receipt.sales_in_reply_to IS NULL AND cardinality(receipt.sales_references) = 0
          AND (m.sales_transport_at < receipt.sales_transport_at OR
            (m.sales_transport_at IS NULL AND m.dispatched_at < receipt.sales_transport_at)) THEN 3
      END AS priority, e.provider
    FROM comms_messages m
    JOIN comms_streams s ON s.id = m.stream_id
    JOIN comms_endpoints e ON e.id = s.endpoint_id
    LEFT JOIN outbox_items i ON i.send_key = m.client_request_id
      AND i.team_id = e.team_id AND i.organization_id = e.organization_id
      AND coalesce(i.email_sender_endpoint_id, i.endpoint_id) = e.id AND i.channel = e.provider::text
      AND i.status IN ('sending','sent')
    WHERE m.stream_id = receipt.stream_id AND m.conversation_id = receipt.conversation_id AND m.kind = 'outbound'
      AND m.delivery_state IN ('sent','dispatching','delivery_unknown','pending')
      AND sales_addressed(m, receipt.sales_participant)
      AND (m.dispatched_at IS NOT NULL OR m.sales_transport_at IS NOT NULL)
      -- Direct/chain references to answered or non-Outbox messages still take
      -- precedence. They cannot be reassigned to another open wait.
      AND (m.rfc_message_id = receipt.sales_in_reply_to OR m.rfc_message_id = ANY(receipt.sales_references)
        OR (i.id IS NOT NULL AND NOT EXISTS (
          SELECT 1 FROM comms_messages previous WHERE previous.sales_reply_target_id = m.id
          AND previous.sales_transport_at < receipt.sales_transport_at)))
  ), ranked AS (
    SELECT *, dense_rank() OVER (ORDER BY priority,
      CASE WHEN provider = 'sms' AND priority = 3 THEN send_order END DESC NULLS LAST) AS preference
    FROM candidates WHERE priority IS NOT NULL
  )
  SELECT (array_agg(id))[1], (array_agg(item) FILTER (WHERE priority <> 3 OR sales_transport_at IS NOT NULL))[1], (array_agg(relationship))[1], bool_and(is_primary)
    INTO selected, target_item, selected_relationship, matched_primary
    FROM ranked WHERE preference = 1 HAVING count(*) = 1;

  IF target_item IS NULL OR EXISTS (SELECT 1 FROM comms_messages WHERE sales_reply_target_id = selected)
    THEN RETURN; END IF;
  UPDATE comms_messages SET sales_reply_target_id = selected WHERE id = receipt.id AND sales_reply_target_id IS NULL;
  IF NOT FOUND THEN RETURN; END IF;
  UPDATE outbox_items SET answered_by_message_id = receipt.id
    WHERE id = target_item AND status = 'sent' AND message_id = selected AND answered_by_message_id IS NULL;
  IF matched_primary THEN
    UPDATE sales_relationships SET stage = 'cold', generation = generation + 1, evaluate_after = CURRENT_TIMESTAMP
      WHERE id = selected_relationship AND stage = 'uncontacted';
  END IF;
END $$;

CREATE FUNCTION reconcile_outbox_reply(target UUID) RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE outbound comms_messages%ROWTYPE; arrival comms_messages%ROWTYPE; item outbox_items%ROWTYPE;
BEGIN
  SELECT * INTO outbound FROM comms_messages WHERE id = target AND kind = 'outbound' AND client_request_id IS NOT NULL;
  IF NOT FOUND THEN RETURN; END IF;
  SELECT i.* INTO item FROM outbox_items i JOIN comms_streams s ON s.id = outbound.stream_id
    JOIN comms_endpoints e ON e.id = s.endpoint_id
    WHERE i.send_key = outbound.client_request_id AND i.status IN ('sending','sent')
      AND coalesce(i.email_sender_endpoint_id, i.endpoint_id) = e.id AND i.team_id = e.team_id
      AND i.organization_id = e.organization_id AND i.channel = e.provider::text;
  IF NOT FOUND THEN RETURN; END IF;
  PERFORM id FROM comms_conversations WHERE id = outbound.conversation_id FOR UPDATE;
  IF outbound.dispatched_at IS NOT NULL OR outbound.sales_transport_at IS NOT NULL THEN
    FOR arrival IN SELECT m.* FROM comms_messages m WHERE m.stream_id = outbound.stream_id
      AND m.conversation_id = outbound.conversation_id AND m.sales_inbound_kind = 'customer'
      AND m.sales_reply_target_id IS NULL AND (m.sales_in_reply_to = outbound.rfc_message_id
        OR outbound.rfc_message_id = ANY(m.sales_references) OR m.sales_transport_at > coalesce(outbound.sales_transport_at, outbound.dispatched_at))
      ORDER BY m.sales_transport_at NULLS LAST, m.id LOOP
      PERFORM sales_match_receipt(arrival);
    END LOOP;
  END IF;
  UPDATE outbox_items i SET answered_by_message_id = m.id FROM comms_messages m
    WHERE i.id = item.id AND i.status = 'sent' AND i.message_id = target AND i.answered_by_message_id IS NULL
      AND m.sales_reply_target_id = target;
END $$;

CREATE FUNCTION sales_outbox_settled() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM reconcile_outbox_reply(NEW.message_id);
  RETURN NULL;
END $$;
CREATE TRIGGER sales_outbox_settled AFTER INSERT OR UPDATE OF status, message_id ON outbox_items
  FOR EACH ROW WHEN (NEW.status = 'sent' AND NEW.message_id IS NOT NULL) EXECUTE FUNCTION sales_outbox_settled();

CREATE FUNCTION sales_message_arrived() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.kind = 'outbound' AND NEW.client_request_id IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM outbox_items WHERE send_key = NEW.client_request_id) THEN RETURN NULL; END IF;
    PERFORM id FROM comms_conversations WHERE id = NEW.conversation_id FOR UPDATE;
    IF NEW.sales_transport_at IS NOT NULL AND (TG_OP = 'INSERT' OR OLD.sales_transport_at IS NULL) THEN
      UPDATE sales_relationships r SET stage = CASE WHEN r.stage = 'uncontacted' THEN 'cold' ELSE r.stage END,
        generation = generation + 1, evaluate_after = CURRENT_TIMESTAMP
        FROM outbox_items i, comms_streams s, comms_endpoints e
        WHERE i.send_key = NEW.client_request_id AND i.status IN ('sending','sent') AND s.id = NEW.stream_id
          AND e.id = s.endpoint_id AND coalesce(i.email_sender_endpoint_id, i.endpoint_id) = e.id
          AND i.organization_id = e.organization_id AND i.team_id = e.team_id AND i.channel = e.provider::text
          AND r.id = i.sales_relationship_id AND r.address = NEW.sales_participant;
    END IF;
    PERFORM reconcile_outbox_reply(NEW.id);
  ELSIF (TG_OP = 'INSERT' OR OLD.sales_inbound_kind IS NULL)
    AND NEW.kind = 'inbound' AND NEW.sales_inbound_kind = 'customer'
    AND NEW.provider_deleted_at IS NULL AND NEW.provider_message_id IS NOT NULL THEN
    PERFORM id FROM comms_conversations WHERE id = NEW.conversation_id FOR UPDATE;
    UPDATE comms_conversations SET awaiting_first_reply = false WHERE id = NEW.conversation_id AND awaiting_first_reply;
    UPDATE sales_relationships r SET generation = generation + 1, evaluate_after = CURRENT_TIMESTAMP
      FROM comms_streams s WHERE s.id = NEW.stream_id AND r.id = s.sales_relationship_id
      AND lower(trim(s.customer_address)) = NEW.sales_participant;
    PERFORM sales_match_receipt(NEW);
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER sales_message_arrived AFTER INSERT OR UPDATE OF delivery_state, sales_transport_at, rfc_message_id,
  delivered_at, sales_inbound_kind ON comms_messages FOR EACH ROW EXECUTE FUNCTION sales_message_arrived();
