ALTER TABLE agent_mailbox_messages ADD COLUMN trigger_delivery_id uuid;
CREATE UNIQUE INDEX agent_mailbox_messages_trigger_delivery_id_key
  ON agent_mailbox_messages (trigger_delivery_id);
ALTER TABLE agent_mailbox_messages ADD CONSTRAINT agent_mailbox_messages_trigger_delivery_id_fkey
  FOREIGN KEY (trigger_delivery_id) REFERENCES agent_trigger_deliveries (id) ON DELETE SET NULL ON UPDATE CASCADE;
