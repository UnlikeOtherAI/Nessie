SET lock_timeout = '5s';
SET statement_timeout = '120s';

ALTER TABLE cloud_browsers
  ADD COLUMN stop_retry_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ADD COLUMN stop_attempts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE cloud_browsers ADD CONSTRAINT cloud_browser_stop_attempts_nonnegative CHECK (stop_attempts >= 0);
CREATE INDEX cloud_browsers_status_stop_retry_at_idx ON cloud_browsers(status, stop_retry_at);
