ALTER TABLE site_agent_host_rounds ADD COLUMN action_name text;
ALTER TABLE site_agent_host_rounds ADD COLUMN cards jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE site_agent_host_rounds ADD CONSTRAINT site_agent_host_round_cards_bound
  CHECK (jsonb_typeof(cards) = 'array' AND jsonb_array_length(cards) <= 4);
