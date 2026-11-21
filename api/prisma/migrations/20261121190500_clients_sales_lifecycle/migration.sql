ALTER TABLE teams ADD COLUMN sales_stages JSONB, ADD COLUMN sales_rules_version INTEGER NOT NULL DEFAULT 0;
CREATE TABLE sales_relationships (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  team_id UUID NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  endpoint_id UUID NOT NULL REFERENCES comms_endpoints(id) ON DELETE CASCADE,
  address TEXT NOT NULL,
  contact_id UUID REFERENCES comms_contacts(id) ON DELETE CASCADE,
  stage_confirmed BOOLEAN NOT NULL DEFAULT true,
  stage TEXT NOT NULL DEFAULT 'uncontacted',
  generation INTEGER NOT NULL DEFAULT 1,
  evaluated_generation INTEGER NOT NULL DEFAULT 0,
  evaluated_rules_version INTEGER,
  evaluate_after TIMESTAMP(3) DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (team_id, contact_id)
);
CREATE UNIQUE INDEX sales_relationship_provisional_key ON sales_relationships(team_id,endpoint_id,address) WHERE contact_id IS NULL;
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

-- A source is one bounded transport key on one endpoint. A contact relationship
-- retains a representative source endpoint while it has any remaining sources.
CREATE TABLE sales_relationship_sources (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  team_id UUID NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  endpoint_id UUID NOT NULL REFERENCES comms_endpoints(id) ON DELETE CASCADE,
  address TEXT NOT NULL,
  allow_identity BOOLEAN NOT NULL,
  relationship_id UUID NOT NULL REFERENCES sales_relationships(id) ON DELETE CASCADE,
  UNIQUE (team_id, endpoint_id, address, allow_identity),
  UNIQUE (id, relationship_id)
);
CREATE INDEX sales_sources_identity_lookup ON sales_relationship_sources(team_id, address) WHERE allow_identity;
CREATE INDEX sales_sources_proof ON sales_relationship_sources(relationship_id, endpoint_id);
-- Changing the mapping moves exactly this source's items/streams in the same transaction.
ALTER TABLE outbox_items ADD COLUMN sales_source_id UUID,
  ADD FOREIGN KEY (sales_source_id, sales_relationship_id) REFERENCES sales_relationship_sources(id,relationship_id)
    ON UPDATE CASCADE ON DELETE SET NULL;
ALTER TABLE comms_streams ADD COLUMN sales_source_id UUID,
  ADD FOREIGN KEY (sales_source_id, sales_relationship_id) REFERENCES sales_relationship_sources(id,relationship_id)
    ON UPDATE CASCADE ON DELETE SET NULL;
CREATE INDEX outbox_items_sales_source_id_idx ON outbox_items(sales_source_id);
CREATE INDEX comms_streams_sales_source_id_idx ON comms_streams(sales_source_id);

-- Historical references deliberately survive removal of an endpoint or contact.
CREATE TABLE sales_relationship_moves (
  id BIGSERIAL PRIMARY KEY,
  team_id UUID NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  source_id UUID NOT NULL,
  previous_id UUID NOT NULL,
  relationship_id UUID NOT NULL,
  moved_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE FUNCTION sales_provider_scope(account comms_endpoints) RETURNS TEXT LANGUAGE sql IMMUTABLE STRICT AS $$
  SELECT CASE WHEN account.provider IN ('facebook','instagram') THEN account.external_account_id
    WHEN account.provider = 'web' THEN account.id::text ELSE '' END
$$;

CREATE FUNCTION sales_relationship_source_for(account UUID, recipient TEXT, allow_match BOOLEAN)
RETURNS sales_relationship_sources LANGUAGE plpgsql AS $$
DECLARE
  ep comms_endpoints%ROWTYPE;
  src sales_relationship_sources%ROWTYPE;
  participant TEXT := btrim(recipient);
  owner UUID;
  destination UUID;
BEGIN
  IF participant IS NULL OR octet_length(participant) NOT BETWEEN 1 AND 320 THEN RETURN NULL; END IF;
  SELECT e.* INTO ep FROM comms_endpoints e
    JOIN teams t ON t.id=e.team_id JOIN projects p ON p.id=t.project_id AND p.organization_id=e.organization_id
    WHERE e.id=account FOR SHARE OF e;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF ep.provider = 'email' THEN
    participant := lower(participant);
    IF participant !~ '^[^[:space:]<>,;@]+@[^[:space:]<>,;@]+$' THEN RETURN NULL; END IF;
  ELSIF ep.provider = 'sms' THEN
    IF participant !~ '^\+[1-9][0-9]{1,14}$' THEN RETURN NULL; END IF;
  ELSIF NOT allow_match THEN
    RETURN NULL; -- Names, display handles and unverified scoped IDs are never aliases.
  END IF;

  -- Same lock as resolveContactIdentity. An intake racing preparation cannot
  -- miss a just-created provisional source when it promotes the sender key.
  PERFORM pg_advisory_xact_lock(hashtextextended(concat_ws(':','comms-identity',ep.organization_id,
    ep.team_id,ep.provider,sales_provider_scope(ep),participant),0));
  SELECT * INTO src FROM sales_relationship_sources WHERE team_id=ep.team_id AND endpoint_id=ep.id
    AND address=participant AND allow_identity=allow_match FOR UPDATE;
  IF allow_match THEN
    SELECT c.id INTO owner FROM comms_contact_identities i
      JOIN comms_contacts c ON c.id=i.contact_id AND c.team_id=i.team_id AND c.organization_id=i.organization_id
      WHERE i.team_id=ep.team_id AND i.organization_id=ep.organization_id AND i.provider=ep.provider
        AND i.provider_scope=sales_provider_scope(ep) AND i.sender_key=participant AND c.merged_into_id IS NULL;
  END IF;
  IF src.id IS NULL AND owner IS NULL AND ep.provider NOT IN ('email','sms') THEN RETURN NULL; END IF;
  IF src.id IS NOT NULL AND EXISTS (
    SELECT 1 FROM sales_relationships r WHERE r.id=src.relationship_id AND r.contact_id IS NOT DISTINCT FROM owner
  ) THEN RETURN src; END IF;

  IF owner IS NOT NULL THEN
    INSERT INTO sales_relationships(team_id,contact_id,endpoint_id,address) VALUES(ep.team_id,owner,ep.id,participant)
      ON CONFLICT (team_id,contact_id) DO UPDATE SET contact_id=EXCLUDED.contact_id RETURNING id INTO destination;
  ELSE
    INSERT INTO sales_relationships(team_id,endpoint_id,address) VALUES(ep.team_id,ep.id,participant)
      ON CONFLICT (team_id,endpoint_id,address) WHERE contact_id IS NULL DO UPDATE SET address=EXCLUDED.address RETURNING id INTO destination;
  END IF;
  IF src.id IS NULL THEN
    INSERT INTO sales_relationship_sources(team_id,endpoint_id,address,allow_identity,relationship_id)
      VALUES(ep.team_id,ep.id,participant,allow_match,destination) RETURNING * INTO src;
    UPDATE sales_relationships SET generation=generation+1, evaluate_after=CURRENT_TIMESTAMP WHERE id=destination;
  ELSE
    INSERT INTO sales_relationship_moves(team_id,source_id,previous_id,relationship_id)
      VALUES(ep.team_id,src.id,src.relationship_id,destination);
    -- Old semantic decisions may rely on evidence that just moved away.
    -- Keep both marks hidden until a fresh stage is committed under the new generation.
    UPDATE sales_relationships SET generation=generation+1, stage='uncontacted', stage_confirmed=false,
      evaluate_after=CURRENT_TIMESTAMP WHERE id IN (src.relationship_id,destination);
    UPDATE sales_relationship_sources SET relationship_id=destination WHERE id=src.id RETURNING * INTO src;
  END IF;
  RETURN src;
END $$;

CREATE FUNCTION sales_relationship_for(account UUID, recipient TEXT) RETURNS UUID LANGUAGE sql VOLATILE AS $$
  SELECT (sales_relationship_source_for(account, recipient, true)).relationship_id
$$;

-- These resolvers are shared by new writes and resumable legacy backfill. Each
-- returns both columns of the source FK. Replaying a resolved row is read-only.
CREATE FUNCTION sales_item_source(item outbox_items) RETURNS sales_relationship_sources LANGUAGE plpgsql AS $$
DECLARE account UUID; participant TEXT;
BEGIN
  SELECT id INTO account FROM comms_endpoints WHERE id=COALESCE(item.email_sender_endpoint_id,item.endpoint_id)
    AND team_id=item.team_id AND organization_id=item.organization_id AND provider::text=item.channel FOR SHARE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  -- Addressing is saved as typed. The first nonempty To owns this item.
  participant := CASE WHEN item.channel='email'
    THEN split_part(replace(regexp_replace(COALESCE(item.email_to,item.recipient_address),
      '^[[:space:],;]+',''),';',','),',',1)
    ELSE item.recipient_address END;
  RETURN sales_relationship_source_for(account,participant,true);
END $$;

CREATE FUNCTION sales_stream_source(stream comms_streams) RETURNS sales_relationship_sources LANGUAGE plpgsql AS $$
DECLARE participant TEXT;
BEGIN
  IF stream.identity_id IS NULL THEN
    RETURN sales_relationship_source_for(stream.endpoint_id,stream.customer_address,false);
  END IF;
  SELECT i.sender_key INTO participant FROM comms_endpoints e JOIN comms_contact_identities i
    ON i.id=stream.identity_id AND i.organization_id=e.organization_id AND i.team_id=e.team_id
      AND i.provider=e.provider AND i.provider_scope=sales_provider_scope(e)
    WHERE e.id=stream.endpoint_id FOR SHARE OF e,i;
  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN sales_relationship_source_for(stream.endpoint_id,participant,true);
END $$;

CREATE FUNCTION attach_sales_relationship() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE src sales_relationship_sources%ROWTYPE;
BEGIN
  IF TG_TABLE_NAME='outbox_items' THEN
    src := sales_item_source(NEW);
  ELSE
    src := sales_stream_source(NEW);
  END IF;
  NEW.sales_relationship_id := src.relationship_id;
  NEW.sales_source_id := src.id;
  IF TG_OP='UPDATE' AND OLD.sales_source_id IS NOT NULL AND OLD.sales_source_id IS DISTINCT FROM NEW.sales_source_id THEN
    UPDATE sales_relationships SET generation=generation+1, stage='uncontacted', stage_confirmed=false,
      evaluate_after=CURRENT_TIMESTAMP WHERE id=OLD.sales_relationship_id;
    -- A retargeted draft adds evidence to the destination. Keep its established
    -- decision until judgment; only the relationship that lost evidence is stale.
    UPDATE sales_relationships SET generation=generation+1,evaluate_after=CURRENT_TIMESTAMP
      WHERE id=NEW.sales_relationship_id AND id IS DISTINCT FROM OLD.sales_relationship_id;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER outbox_sales_relationship BEFORE INSERT OR UPDATE OF email_to,email_sender_endpoint_id,
  recipient_address,endpoint_id,channel,organization_id,team_id ON outbox_items FOR EACH ROW EXECUTE FUNCTION attach_sales_relationship();
CREATE TRIGGER stream_sales_relationship BEFORE INSERT OR UPDATE OF customer_address,endpoint_id,identity_id
  ON comms_streams FOR EACH ROW EXECUTE FUNCTION attach_sales_relationship();

CREATE FUNCTION refresh_sales_identity(key_row comms_contact_identities) RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE src RECORD;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(concat_ws(':','comms-identity',key_row.organization_id,
    key_row.team_id,key_row.provider,key_row.provider_scope,key_row.sender_key),0));
  FOR src IN SELECT s.endpoint_id,s.address FROM sales_relationship_sources s JOIN comms_endpoints e ON e.id=s.endpoint_id
    WHERE s.allow_identity AND s.team_id=key_row.team_id AND s.address=key_row.sender_key
      AND e.organization_id=key_row.organization_id AND e.provider=key_row.provider
      AND sales_provider_scope(e)=key_row.provider_scope ORDER BY e.id LOOP
    PERFORM sales_relationship_source_for(src.endpoint_id,src.address,true);
  END LOOP;
END $$;

CREATE FUNCTION sales_identity_changed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN PERFORM refresh_sales_identity(OLD); END IF;
  IF TG_OP <> 'DELETE' THEN PERFORM refresh_sales_identity(NEW); END IF;
  IF TG_OP='UPDATE' AND (OLD.sender_key,OLD.provider,OLD.provider_scope,OLD.team_id,OLD.organization_id)
      IS DISTINCT FROM (NEW.sender_key,NEW.provider,NEW.provider_scope,NEW.team_id,NEW.organization_id) THEN
    UPDATE comms_streams SET identity_id=NEW.id WHERE identity_id=NEW.id;
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER sales_identity_changed AFTER INSERT OR DELETE OR UPDATE OF contact_id,sender_key,provider,
  provider_scope,team_id,organization_id ON comms_contact_identities FOR EACH ROW EXECUTE FUNCTION sales_identity_changed();

CREATE FUNCTION sales_contact_decision_changed() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE subject UUID;
BEGIN
  IF TG_TABLE_NAME='comms_contact_identity_assignments' THEN
    SELECT contact_id INTO subject FROM comms_contact_identities WHERE id=COALESCE(NEW.identity_id,OLD.identity_id);
  ELSE
    IF TG_OP='UPDATE' AND OLD.contact_id IS DISTINCT FROM NEW.contact_id THEN
      UPDATE sales_relationships SET generation=generation+1,evaluate_after=CURRENT_TIMESTAMP WHERE contact_id=OLD.contact_id;
    END IF;
    subject := COALESCE(NEW.contact_id,OLD.contact_id);
  END IF;
  UPDATE sales_relationships SET generation=generation+1,evaluate_after=CURRENT_TIMESTAMP WHERE contact_id=subject;
  RETURN NULL;
END $$;
CREATE TRIGGER sales_assignment_changed AFTER INSERT OR DELETE OR UPDATE OF revoked_at ON comms_contact_identity_assignments
  FOR EACH ROW EXECUTE FUNCTION sales_contact_decision_changed();
CREATE TRIGGER sales_record_link_changed AFTER INSERT OR DELETE OR UPDATE OF revoked_at,contact_id ON comms_contact_record_links
  FOR EACH ROW EXECUTE FUNCTION sales_contact_decision_changed();

CREATE TABLE sales_relationship_evidence_endpoints (
  relationship_id UUID NOT NULL REFERENCES sales_relationships(id) ON DELETE CASCADE,
  endpoint_id UUID NOT NULL REFERENCES comms_endpoints(id) ON DELETE CASCADE,
  PRIMARY KEY (relationship_id,endpoint_id)
);
CREATE INDEX sales_evidence_endpoint_relationship_idx ON sales_relationship_evidence_endpoints(endpoint_id,relationship_id);

-- Include every current source. The evaluator may add dependencies in the same
-- transaction as a judgment, but cannot remove one and keep that judgment.
CREATE FUNCTION sales_evidence_removed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE sales_relationships SET generation=generation+1,stage_confirmed=false,
    stage='uncontacted',evaluate_after=CURRENT_TIMESTAMP WHERE id=OLD.relationship_id;
  -- A current source is a mandatory dependency for the *next* judgment too.
  INSERT INTO sales_relationship_evidence_endpoints(relationship_id,endpoint_id)
    SELECT OLD.relationship_id,OLD.endpoint_id
    WHERE EXISTS (SELECT 1 FROM sales_relationship_sources
      WHERE relationship_id=OLD.relationship_id AND endpoint_id=OLD.endpoint_id)
      AND EXISTS (SELECT 1 FROM comms_endpoints WHERE id=OLD.endpoint_id)
      AND EXISTS (SELECT 1 FROM sales_relationships WHERE id=OLD.relationship_id)
    ON CONFLICT DO NOTHING;
  RETURN NULL;
END $$;
CREATE TRIGGER sales_evidence_removed AFTER DELETE OR UPDATE OF relationship_id,endpoint_id
  ON sales_relationship_evidence_endpoints FOR EACH ROW EXECUTE FUNCTION sales_evidence_removed();

CREATE FUNCTION sales_source_evidence_changed() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE home sales_relationship_sources%ROWTYPE;
BEGIN
  IF TG_OP <> 'DELETE' THEN
    INSERT INTO sales_relationship_evidence_endpoints VALUES (NEW.relationship_id,NEW.endpoint_id) ON CONFLICT DO NOTHING;
    -- A previously empty contact can regain a source after its old endpoint
    -- changed teams. Its representative must belong to the current mapping.
    UPDATE sales_relationships r SET endpoint_id=NEW.endpoint_id,address=NEW.address
      WHERE r.id=NEW.relationship_id AND r.contact_id IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM sales_relationship_sources s WHERE s.relationship_id=r.id AND s.endpoint_id=r.endpoint_id);
  END IF;
  IF TG_OP <> 'INSERT' THEN
    SELECT * INTO home FROM sales_relationship_sources WHERE relationship_id=OLD.relationship_id
      ORDER BY endpoint_id,id LIMIT 1;
    IF home.id IS NOT NULL THEN
      UPDATE sales_relationships SET endpoint_id=home.endpoint_id,address=home.address
        WHERE id=OLD.relationship_id AND contact_id IS NOT NULL AND endpoint_id=OLD.endpoint_id;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM sales_relationship_sources WHERE relationship_id=OLD.relationship_id AND endpoint_id=OLD.endpoint_id) THEN
      DELETE FROM sales_relationship_evidence_endpoints WHERE relationship_id=OLD.relationship_id AND endpoint_id=OLD.endpoint_id;
    END IF;
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER sales_source_evidence_changed AFTER INSERT OR DELETE OR UPDATE OF relationship_id,endpoint_id
  ON sales_relationship_sources FOR EACH ROW EXECUTE FUNCTION sales_source_evidence_changed();

-- Rehome the canonical row before the endpoint foreign key cascades.
CREATE FUNCTION sales_endpoint_retiring() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM sales_relationship_sources WHERE endpoint_id=OLD.id;
  RETURN OLD;
END $$;
CREATE TRIGGER sales_endpoint_retiring BEFORE DELETE ON comms_endpoints
  FOR EACH ROW EXECUTE FUNCTION sales_endpoint_retiring();

CREATE FUNCTION sales_endpoint_scope_changed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE sales_relationships SET generation=generation+1,stage_confirmed=false,stage='uncontacted',
    evaluate_after=CURRENT_TIMESTAMP WHERE id IN (SELECT relationship_id FROM sales_relationship_evidence_endpoints WHERE endpoint_id=NEW.id);
  DELETE FROM sales_relationship_sources WHERE endpoint_id=NEW.id;
  UPDATE comms_streams SET endpoint_id=NEW.id WHERE endpoint_id=NEW.id;
  UPDATE outbox_items SET endpoint_id=endpoint_id WHERE email_sender_endpoint_id=NEW.id
    OR (email_sender_endpoint_id IS NULL AND endpoint_id=NEW.id);
  RETURN NULL;
END $$;
CREATE TRIGGER sales_endpoint_scope_changed AFTER UPDATE OF provider,external_account_id,team_id,organization_id
  ON comms_endpoints FOR EACH ROW WHEN ((OLD.provider,OLD.external_account_id,OLD.team_id,OLD.organization_id)
    IS DISTINCT FROM (NEW.provider,NEW.external_account_id,NEW.team_id,NEW.organization_id)) EXECUTE FUNCTION sales_endpoint_scope_changed();

CREATE FUNCTION sales_stage_is_visible(org UUID, selected_team UUID, relationship UUID, readable_endpoints UUID[])
RETURNS BOOLEAN LANGUAGE sql STABLE AS $$
  SELECT EXISTS (SELECT 1 FROM sales_relationships r JOIN teams t ON t.id=r.team_id
    JOIN projects p ON p.id=t.project_id AND p.organization_id=org
    WHERE r.id=relationship AND r.team_id=selected_team AND r.stage_confirmed AND (r.endpoint_id=ANY(readable_endpoints)) IS TRUE
      AND EXISTS (SELECT 1 FROM sales_relationship_sources s WHERE s.relationship_id=r.id)
      AND NOT EXISTS (SELECT 1 FROM sales_relationship_sources s WHERE s.relationship_id=r.id
        AND (s.endpoint_id=ANY(readable_endpoints)) IS NOT TRUE)
      AND NOT EXISTS (SELECT 1 FROM sales_relationship_evidence_endpoints s LEFT JOIN comms_endpoints e ON e.id=s.endpoint_id
        WHERE s.relationship_id=r.id AND (e.team_id IS DISTINCT FROM selected_team OR e.organization_id IS DISTINCT FROM org
          OR (s.endpoint_id=ANY(readable_endpoints)) IS NOT TRUE)))
$$;

-- Read the canonical message's provider outcome, including recovery after a delayed receipt.
CREATE FUNCTION reconcile_outbox_reply(target UUID) RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE outbound comms_messages%ROWTYPE; answer UUID; relationship UUID; item UUID;
BEGIN
  SELECT * INTO outbound FROM comms_messages WHERE id = target;
  SELECT id,sales_relationship_id INTO item,relationship FROM outbox_items WHERE message_id = target AND status = 'sent';
  IF NOT FOUND THEN RETURN; END IF;
  PERFORM id FROM comms_conversations WHERE id = outbound.conversation_id FOR UPDATE;
  SELECT m.id INTO answer FROM comms_messages m
   WHERE m.conversation_id = outbound.conversation_id AND m.stream_id = outbound.stream_id AND m.kind = 'inbound'
     AND m.provider_deleted_at IS NULL AND m.no_reply_needed_at IS NULL
     AND (m.reply_to_message_id = target OR (m.reply_to_message_id IS NULL AND m.occurred_at >= outbound.occurred_at
       AND NOT EXISTS (SELECT 1 FROM outbox_items other JOIN comms_messages sent ON sent.id = other.message_id
         WHERE other.conversation_id = outbound.conversation_id AND other.id <> item AND other.status = 'sent'
           AND sent.stream_id = outbound.stream_id AND sent.occurred_at <= m.occurred_at
           AND other.answered_by_message_id IS NULL)))
   ORDER BY (m.reply_to_message_id = target) DESC NULLS LAST, m.occurred_at, m.id LIMIT 1;
  IF answer IS NOT NULL THEN
    UPDATE outbox_items SET answered_by_message_id = answer WHERE id = item AND answered_by_message_id IS NULL;
  END IF;
  IF answer IS NOT NULL OR outbound.delivery_state = 'sent' OR outbound.delivered_at IS NOT NULL THEN
    UPDATE sales_relationships SET stage = 'cold', generation = generation + 1, evaluate_after = CURRENT_TIMESTAMP
      WHERE id = relationship AND stage = 'uncontacted';
  END IF;
END $$;

CREATE FUNCTION sales_outbox_settled() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status = 'sent' AND NEW.message_id IS NOT NULL THEN
    PERFORM reconcile_outbox_reply(NEW.message_id);
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER sales_outbox_settled AFTER UPDATE OF status, message_id ON outbox_items
  FOR EACH ROW EXECUTE FUNCTION sales_outbox_settled();

CREATE FUNCTION sales_message_arrived() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE relationship UUID; pending RECORD;
BEGIN
  IF NEW.kind = 'outbound' THEN
    IF TG_OP = 'INSERT' AND EXISTS (SELECT 1 FROM outbox_items WHERE send_key = NEW.client_request_id)
       AND NOT EXISTS (SELECT 1 FROM comms_messages WHERE conversation_id = NEW.conversation_id AND id <> NEW.id) THEN
      UPDATE comms_conversations SET awaiting_first_reply = true WHERE id = NEW.conversation_id;
    END IF;
    PERFORM reconcile_outbox_reply(NEW.id);
  ELSIF NEW.kind = 'inbound' AND TG_OP = 'INSERT' AND NEW.no_reply_needed_at IS NULL AND NEW.provider_deleted_at IS NULL THEN
    UPDATE comms_conversations SET awaiting_first_reply = false WHERE id = NEW.conversation_id;
    SELECT sales_relationship_id INTO relationship FROM comms_streams WHERE id = NEW.stream_id;
    UPDATE sales_relationships SET generation = generation + 1, evaluate_after = CURRENT_TIMESTAMP WHERE id = relationship;
    FOR pending IN SELECT message_id FROM outbox_items WHERE conversation_id = NEW.conversation_id
      AND status = 'sent' AND answered_by_message_id IS NULL ORDER BY id LOOP
      PERFORM reconcile_outbox_reply(pending.message_id);
    END LOOP;
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER sales_message_arrived AFTER INSERT OR UPDATE OF delivery_state, delivered_at ON comms_messages
  FOR EACH ROW EXECUTE FUNCTION sales_message_arrived();
