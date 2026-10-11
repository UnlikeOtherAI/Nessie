-- A person's private model choice for a built-in may name a Ledger pair their
-- team allows, not only one of their own linked plans. An agent-wide row
-- (empty scope_user_id) remains a personal-plan funding grant.
ALTER TABLE model_subscription_agent_grants ALTER COLUMN subscription_id DROP NOT NULL;
ALTER TABLE model_subscription_agent_grants
  ADD CONSTRAINT model_subscription_agent_grants_ledger_private_check
  CHECK (subscription_id IS NOT NULL OR scope_user_id <> '');
