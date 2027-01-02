-- Worker-owned outage episode and multi-replica failure state for T3 ticket links.
-- Cleared only by a successful worker observation check (never by API Dev refreshes),
-- so one outage produces one wake across replicas and recovery starts a fresh episode.
CREATE TABLE IF NOT EXISTS dev_thread_loss_state (
  link_id uuid PRIMARY KEY REFERENCES dev_thread_links(id) ON DELETE CASCADE,
  episode_id uuid NOT NULL,
  failure_reason text,
  failure_count integer NOT NULL DEFAULT 0 CHECK (failure_count >= 0),
  updated_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
