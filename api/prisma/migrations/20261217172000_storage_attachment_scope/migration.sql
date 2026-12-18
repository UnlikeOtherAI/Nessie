CREATE INDEX storage_usage_attachment_scope_idx
  ON public.storage_usage_events (organization_id, attachment_id, occurred_at DESC);
