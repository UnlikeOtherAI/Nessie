ALTER TABLE outbox_items
  ADD COLUMN content_version INTEGER NOT NULL DEFAULT 1 CHECK (content_version > 0),
  ADD COLUMN content_session UUID,
  ADD COLUMN content_author_id UUID,
  ADD COLUMN content_author_kind TEXT CHECK (content_author_kind IN ('person','agent')),
  ADD COLUMN content_saved_at TIMESTAMP(3),
  ADD COLUMN pinned_content_version INTEGER;

CREATE TABLE outbox_item_versions (
  item_id UUID NOT NULL REFERENCES outbox_items(id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  saved_at TIMESTAMP(3),
  author_id UUID,
  author_kind TEXT,
  subject TEXT,
  body TEXT NOT NULL,
  "to" TEXT NOT NULL,
  cc TEXT,
  sender_id UUID NOT NULL,
  PRIMARY KEY (item_id, version)
);

-- Editor retries are fenced by the original item lock and its writer permission.
CREATE TABLE outbox_edit_receipts (
  item_id UUID NOT NULL REFERENCES outbox_items(id) ON DELETE CASCADE,
  actor_id UUID NOT NULL,
  mutation_key TEXT NOT NULL,
  digest TEXT NOT NULL,
  PRIMARY KEY (item_id, actor_id, mutation_key)
);

CREATE FUNCTION checkpoint_outbox_content(draft outbox_items) RETURNS void LANGUAGE sql AS $$
  INSERT INTO outbox_item_versions (item_id, version, saved_at, author_id, author_kind, subject, body, "to", cc, sender_id)
  VALUES (draft.id, draft.content_version, draft.content_saved_at, draft.content_author_id, draft.content_author_kind,
    draft.subject, draft.body, COALESCE(draft.email_to, draft.recipient_address), draft.email_cc,
    COALESCE(draft.email_sender_endpoint_id, draft.endpoint_id))
  ON CONFLICT (item_id, version) DO NOTHING;
$$;

-- Only the item triggers write checkpoints. Deleting the parent removes its history.
CREATE FUNCTION guard_outbox_checkpoint() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' AND pg_trigger_depth() > 1 THEN RETURN NEW; END IF;
  IF TG_OP = 'DELETE' AND NOT EXISTS (SELECT FROM outbox_items WHERE id = OLD.item_id) THEN RETURN OLD; END IF;
  RAISE EXCEPTION 'An Outbox content checkpoint is immutable' USING ERRCODE = '23514';
END $$;
CREATE TRIGGER outbox_version_immutable BEFORE INSERT OR UPDATE OR DELETE ON outbox_item_versions
  FOR EACH ROW EXECUTE FUNCTION guard_outbox_checkpoint();

-- An old application can update the words without writing the editor fields.
-- Mark statements that explicitly supply attribution, including successive writes by the same person.
-- The history trigger replaces this transient marker before the row is stored.
CREATE FUNCTION mark_outbox_attribution() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.content_saved_at := '-infinity';
  RETURN NEW;
END $$;
CREATE TRIGGER outbox_attribution_supplied BEFORE UPDATE OF content_author_id ON outbox_items
  FOR EACH ROW EXECUTE FUNCTION mark_outbox_attribution();

CREATE FUNCTION keep_outbox_content_version() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  changed BOOLEAN;
  saved TIMESTAMP(3) := clock_timestamp() AT TIME ZONE 'UTC';
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.content_version := 1;
    NEW.content_session := NULL;
    NEW.content_saved_at := NEW.created_at;
    IF NEW.request_id IS NOT NULL THEN
      SELECT agent_id INTO NEW.content_author_id FROM outbox_requests WHERE id = NEW.request_id;
      NEW.content_author_kind := 'agent';
    ELSE
      -- Added by the later human-origin migration. Older items always carry a request.
      NEW.content_author_id := (to_jsonb(NEW)->>'prepared_by_user_id')::uuid;
      NEW.content_author_kind := CASE WHEN NEW.content_author_id IS NOT NULL THEN 'person' END;
    END IF;
  ELSE
    IF OLD.content_saved_at IS NULL AND OLD.revision = 0 AND OLD.status = 'to_review' AND OLD.request_id IS NOT NULL THEN
      -- Revision zero is the untouched prepare; later revisions have no reliable content timestamp.
      SELECT agent_id INTO OLD.content_author_id FROM outbox_requests WHERE id = OLD.request_id;
      OLD.content_saved_at := OLD.created_at;
      OLD.content_author_kind := 'agent';
    END IF;
    changed := ROW(OLD.subject, OLD.body, COALESCE(OLD.email_to, OLD.recipient_address), COALESCE(OLD.email_cc, ''),
      COALESCE(OLD.email_sender_endpoint_id, OLD.endpoint_id)) IS DISTINCT FROM
      ROW(NEW.subject, NEW.body, COALESCE(NEW.email_to, NEW.recipient_address), COALESCE(NEW.email_cc, ''),
      COALESCE(NEW.email_sender_endpoint_id, NEW.endpoint_id));
    IF OLD.status IN ('sending', 'sent') AND (changed OR OLD.track_opens <> NEW.track_opens) THEN
      RAISE EXCEPTION 'Claimed Outbox content is frozen' USING ERRCODE = '23514';
    END IF;
    NEW.content_version := OLD.content_version;
    IF changed THEN
      IF NEW.status = 'sending' THEN
        NEW.content_author_id := NEW.sending_by_user_id;
        NEW.content_author_kind := 'person';
      ELSIF NEW.status = 'scheduled' THEN
        NEW.content_author_id := NEW.scheduled_by_user_id;
        NEW.content_author_kind := 'person';
      ELSIF NEW.content_saved_at IS DISTINCT FROM '-infinity'::timestamp THEN
        NEW.content_session := NULL;
        NEW.content_author_id := NULL;
        NEW.content_author_kind := NULL;
      END IF;
      IF NEW.content_session IS NULL OR NEW.content_author_kind IS DISTINCT FROM 'person'
          OR NEW.content_session IS DISTINCT FROM OLD.content_session
          OR NEW.content_author_id IS DISTINCT FROM OLD.content_author_id
          OR OLD.content_saved_at IS NULL OR saved >= OLD.content_saved_at + interval '5 minutes'
          OR OLD.status <> NEW.status OR OLD.pinned_content_version IS NOT NULL THEN
        PERFORM checkpoint_outbox_content(OLD);
        NEW.content_version := OLD.content_version + 1;
      END IF;
      NEW.content_saved_at := saved;
    ELSE
      NEW.content_saved_at := OLD.content_saved_at;
      -- Identical words never transfer authorship or join another editor's session.
      IF NEW.content_author_id IS DISTINCT FROM OLD.content_author_id
          OR NEW.content_session IS DISTINCT FROM OLD.content_session THEN NEW.content_session := NULL; END IF;
      NEW.content_author_kind := OLD.content_author_kind;
      NEW.content_author_id := OLD.content_author_id;
    END IF;
    IF OLD.status <> NEW.status THEN NEW.content_session := NULL; END IF;
  END IF;
  NEW.pinned_content_version := CASE WHEN NEW.status IN ('scheduled','sending','sent') THEN NEW.content_version END;
  RETURN NEW;
END $$;

CREATE TRIGGER outbox_item_content_history BEFORE INSERT OR UPDATE ON outbox_items
  FOR EACH ROW EXECUTE FUNCTION keep_outbox_content_version();

CREATE FUNCTION pin_outbox_checkpoint() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM checkpoint_outbox_content(NEW);
  RETURN NULL;
END $$;
CREATE TRIGGER outbox_pin_on_create AFTER INSERT ON outbox_items
  FOR EACH ROW EXECUTE FUNCTION pin_outbox_checkpoint();
CREATE TRIGGER outbox_pin_on_claim AFTER UPDATE ON outbox_items
  FOR EACH ROW WHEN ((NEW.pinned_content_version IS NOT NULL AND
    NEW.pinned_content_version IS DISTINCT FROM OLD.pinned_content_version) OR
    (NEW.content_session IS NULL AND
      (NEW.content_version <> OLD.content_version OR OLD.content_session IS NOT NULL))) EXECUTE FUNCTION pin_outbox_checkpoint();
