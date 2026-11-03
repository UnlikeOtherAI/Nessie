CREATE TABLE site_agent_host_conversations (
  id uuid PRIMARY KEY, installation_id uuid NOT NULL REFERENCES site_agent_installations(id) ON DELETE CASCADE,
  external_subject_ref text NOT NULL, title text NOT NULL CHECK (length(title) BETWEEN 1 AND 120),
  activity_version integer NOT NULL DEFAULT 0, read_version integer NOT NULL DEFAULT 0,
  created_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at timestamp(3) NOT NULL,
  CHECK (read_version >= 0 AND read_version <= activity_version)
);
CREATE INDEX site_agent_host_conversations_installation_id_external_subje_idx
  ON site_agent_host_conversations(installation_id, external_subject_ref, updated_at);
CREATE TABLE site_agent_host_turns (
  id uuid PRIMARY KEY, conversation_id uuid NOT NULL REFERENCES site_agent_host_conversations(id) ON DELETE CASCADE,
  client_turn_id uuid NOT NULL UNIQUE, input_digest text NOT NULL, user_text text NOT NULL CHECK (length(user_text) BETWEEN 1 AND 4000),
  status text NOT NULL DEFAULT 'running' CHECK (status IN ('running','completed','needs_input','stopped','interrupted')),
  instance_id uuid NOT NULL, session_ref text NOT NULL,
  created_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at timestamp(3) NOT NULL
);
CREATE INDEX site_agent_host_turns_conversation_id_created_at_idx ON site_agent_host_turns(conversation_id, created_at);
CREATE UNIQUE INDEX site_agent_host_turns_one_running ON site_agent_host_turns(conversation_id) WHERE status = 'running';
CREATE TABLE site_agent_host_rounds (
  id uuid PRIMARY KEY, turn_id uuid NOT NULL REFERENCES site_agent_host_turns(id) ON DELETE CASCADE,
  round_index integer NOT NULL CHECK (round_index BETWEEN 0 AND 23), input_digest text NOT NULL,
  status text NOT NULL DEFAULT 'processing' CHECK (status IN ('processing','ready','interrupted','abandoned')),
  reply text NOT NULL DEFAULT '' CHECK (length(reply) <= 4000), action_digest text, action_claimed_at timestamp(3),
  created_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, UNIQUE(turn_id, round_index)
);
