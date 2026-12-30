-- What became of a held Gmail or Outlook send that did not leave
-- (docs/standards/connected-mailboxes/delivery.md). Either goes back to being a
-- draft, which alone does not say whether its sender stopped it or it failed.
ALTER TABLE gmail_draft_actions
  ADD COLUMN undone_at timestamp(3),
  ADD COLUMN failure_reason text,
  ADD COLUMN failed_at timestamp(3);

ALTER TABLE microsoft_draft_actions
  ADD COLUMN undone_at timestamp(3),
  ADD COLUMN failure_reason text,
  ADD COLUMN failed_at timestamp(3);
