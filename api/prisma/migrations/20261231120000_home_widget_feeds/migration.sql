-- What a phone's Home Screen widgets may read while the app is closed
-- (docs/standards/home-widgets.md).
CREATE TABLE home_widget_feeds (
  id uuid NOT NULL,
  organization_id uuid NOT NULL,
  user_id uuid NOT NULL,
  team_id uuid NOT NULL,
  project_id uuid NOT NULL,
  installation_id uuid NOT NULL,
  token_hash text NOT NULL,
  session_id text NOT NULL,
  token_version integer NOT NULL,
  uoa_identity jsonb,
  widgets jsonb NOT NULL,
  expires_at timestamp(3) NOT NULL,
  last_used_at timestamp(3),
  created_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamp(3) NOT NULL,
  CONSTRAINT home_widget_feeds_pkey PRIMARY KEY (id),
  CONSTRAINT home_widget_feeds_organization_id_fkey FOREIGN KEY (organization_id)
    REFERENCES organizations(id) ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX home_widget_feeds_token_hash_key ON home_widget_feeds(token_hash);
CREATE UNIQUE INDEX home_widget_feeds_user_id_team_id_installation_id_key
  ON home_widget_feeds(user_id, team_id, installation_id);
CREATE INDEX home_widget_feeds_expires_at_idx ON home_widget_feeds(expires_at);
