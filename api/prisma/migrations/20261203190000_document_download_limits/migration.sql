ALTER TABLE document_public_links
  ADD COLUMN download_mode TEXT,
  ADD COLUMN remaining_downloads INTEGER CHECK (remaining_downloads >= 0),
  ADD COLUMN expires_at TIMESTAMP(3),
  ADD COLUMN recipient_email TEXT,
  ADD COLUMN first_download_at TIMESTAMP(3),
  ADD COLUMN code_hash TEXT,
  ADD COLUMN code_expires_at TIMESTAMP(3),
  ADD COLUMN source_agent_id UUID,
  ADD CONSTRAINT document_download_mode CHECK (
    download_mode IS NULL OR download_mode IN ('everyone', 'count', 'until', 'email')
  ),
  ADD CONSTRAINT document_download_policy CHECK (
    (remaining_downloads IS NOT NULL) = COALESCE(download_mode IN ('count', 'email'), false)
    AND (recipient_email IS NOT NULL) = COALESCE(download_mode = 'email', false)
    AND (expires_at IS NOT NULL) = COALESCE(download_mode = 'until', false)
  );
