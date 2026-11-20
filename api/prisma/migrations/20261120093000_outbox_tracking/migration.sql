ALTER TABLE teams ADD COLUMN outbox_tracking_enabled BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE outbox_items ADD COLUMN track_opens BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN pixel_token UUID,
  ADD COLUMN first_opened_at TIMESTAMP(3),
  ADD COLUMN delivery_report TEXT;
UPDATE outbox_items SET track_opens = false WHERE status IN ('scheduled', 'sending', 'sent');
CREATE UNIQUE INDEX outbox_items_pixel_token_key ON outbox_items(pixel_token);
