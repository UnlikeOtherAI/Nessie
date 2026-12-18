ALTER TABLE executor_t3_session_feeds
  ADD COLUMN snapshot_sequence bigint NOT NULL DEFAULT 0,
  ADD COLUMN snapshot_refreshed_at timestamp(3);

CREATE TABLE executor_t3_organize_turns (
  id uuid PRIMARY KEY,
  executor_id uuid NOT NULL REFERENCES executors(id) ON DELETE CASCADE,
  feed_key uuid NOT NULL,
  position bigserial NOT NULL UNIQUE,
  expires_at timestamp(3) NOT NULL,
  sent_at timestamp(3),
  cancelled boolean NOT NULL DEFAULT false
);
CREATE INDEX executor_t3_organize_turns_executor_id_position_idx
  ON executor_t3_organize_turns (executor_id, position);

CREATE TABLE t3_recent_groups (
  creator_key text NOT NULL,
  folded_name text NOT NULL,
  group_id text NOT NULL,
  name text NOT NULL,
  expires_at timestamp(3) NOT NULL,
  PRIMARY KEY (creator_key, folded_name)
);
CREATE INDEX t3_recent_groups_expires_at_idx ON t3_recent_groups (expires_at);
