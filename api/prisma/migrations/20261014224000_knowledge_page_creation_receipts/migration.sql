CREATE TABLE knowledge_page_creation_receipts (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL,
  team_id uuid NOT NULL,
  actor_type text NOT NULL,
  actor_id text NOT NULL,
  space_id uuid NOT NULL,
  key uuid NOT NULL,
  input_hash text NOT NULL,
  content_hash text NOT NULL,
  page_id uuid,
  parent_page_id uuid,
  created_revision integer NOT NULL,
  created_version_id uuid,
  created_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT knowledge_creation_scope_key UNIQUE (organization_id, team_id, actor_type, actor_id, space_id, key),
  CONSTRAINT knowledge_creation_page_fk FOREIGN KEY (page_id) REFERENCES knowledge_pages(id) ON DELETE SET NULL
);
