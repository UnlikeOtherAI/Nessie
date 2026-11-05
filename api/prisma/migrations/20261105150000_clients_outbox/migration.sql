CREATE TABLE clients_outbox_requests (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  team_id uuid NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  agent_id uuid NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  thread_id uuid NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
  requester_user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  origin_key text NOT NULL UNIQUE,
  title text NOT NULL,
  card_message_id uuid,
  created_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX clients_outbox_requests_team_id_created_at_idx ON clients_outbox_requests(team_id, created_at);
CREATE TABLE clients_outbox_items (
  id uuid PRIMARY KEY,
  request_id uuid NOT NULL REFERENCES clients_outbox_requests(id) ON DELETE CASCADE,
  endpoint_id uuid NOT NULL REFERENCES comms_endpoints(id) ON DELETE CASCADE,
  recipient_key text NOT NULL,
  recipient jsonb NOT NULL,
  channel text NOT NULL,
  status text NOT NULL DEFAULT 'to_review',
  revision integer NOT NULL DEFAULT 0,
  subject text,
  body text NOT NULL,
  agent_subject text,
  agent_body text NOT NULL,
  reason text NOT NULL,
  findings jsonb NOT NULL,
  evidence jsonb NOT NULL,
  prepared_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  sent_back_at timestamp(3), sent_back_by_user_id uuid, sent_back_note text,
  rewrite_message_id uuid,
  skipped_at timestamp(3), skipped_by_user_id uuid,
  send_key uuid UNIQUE, send_started_at timestamp(3), send_by_user_id uuid,
  delivery_state text, delivery_code text, sent_at timestamp(3),
  sent_message_id uuid UNIQUE REFERENCES comms_messages(id) ON DELETE SET NULL,
  CONSTRAINT clients_outbox_items_request_id_recipient_key_key UNIQUE(request_id, recipient_key),
  CONSTRAINT clients_outbox_item_status CHECK(status IN ('to_review','with_agent','sent','skipped')),
  CONSTRAINT clients_outbox_item_channel CHECK(channel IN ('email','sms','whatsapp'))
);
CREATE INDEX clients_outbox_items_request_id_status_id_idx ON clients_outbox_items(request_id, status, id);
CREATE INDEX clients_outbox_items_endpoint_id_status_idx ON clients_outbox_items(endpoint_id, status);
CREATE INDEX clients_outbox_items_delivery_state_send_started_at_idx ON clients_outbox_items(delivery_state, send_started_at);
