-- What became of an email sent from a connected mailbox, after its server took
-- it (docs/standards/connected-mailboxes/delivery.md): why it was not sent,
-- which recipients it came back from, and the copy owed to the Sent folder.
ALTER TYPE "UserAlertKind" ADD VALUE IF NOT EXISTS 'mail_delivery';

ALTER TABLE mailbox_send_actions
  ADD COLUMN failure_reason text,
  ADD COLUMN failure_detail text,
  ADD COLUMN failed_at timestamp(3),
  ADD COLUMN bounces jsonb NOT NULL DEFAULT '[]',
  ADD COLUMN bounced_at timestamp(3),
  ADD COLUMN follow_up_at timestamp(3),
  ADD COLUMN followed_up_at timestamp(3),
  ADD COLUMN sent_copy_ciphertext text;

-- The sweep reads what is due; almost every row is final and has no date here.
CREATE INDEX mailbox_send_actions_follow_up_at_idx ON mailbox_send_actions (follow_up_at);
