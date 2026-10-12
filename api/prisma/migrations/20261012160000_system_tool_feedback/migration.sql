CREATE TABLE system_tool_feedback (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  team_id uuid,
  agent_id uuid NOT NULL,
  run_id uuid,
  voice_session_id uuid,
  user_id uuid,
  tool_call_id text NOT NULL UNIQUE,
  title text NOT NULL,
  expected text NOT NULL,
  discovered text NOT NULL,
  effort text NOT NULL,
  tools text[] NOT NULL,
  suggested_fix text,
  content_hash text NOT NULL,
  embedding_origin jsonb NOT NULL,
  embedding vector,
  embedding_model text,
  embedding_status text NOT NULL DEFAULT 'pending'
    CHECK (embedding_status IN ('pending', 'indexed', 'failed')),
  embedding_error text,
  embedding_attempts integer NOT NULL DEFAULT 0,
  next_embedding_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((run_id IS NOT NULL) <> (voice_session_id IS NOT NULL))
);
-- Vector width is enforced by the canonical EMBEDDING_DIMENSIONS producer
-- and validator; a typmod-free vector follows message/task projection schema.
CREATE INDEX system_tool_feedback_created ON system_tool_feedback (created_at DESC, id);
CREATE INDEX system_tool_feedback_pending ON system_tool_feedback (next_embedding_at)
  WHERE embedding_status <> 'indexed';
CREATE INDEX system_tool_feedback_tools ON system_tool_feedback USING gin (tools);
