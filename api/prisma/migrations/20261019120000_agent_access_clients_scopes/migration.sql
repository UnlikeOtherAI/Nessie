-- Clients over MCP: reading the inbox, contacts, lists, newsletters and
-- forms; changing them; and messaging a customer, which is its own permission
-- and is never granted unless the person ticks it.
--
-- Additive only: existing credentials keep exactly the scopes they hold.

ALTER TYPE "AgentAccessScope" ADD VALUE 'clients_read';
ALTER TYPE "AgentAccessScope" ADD VALUE 'clients_write';
ALTER TYPE "AgentAccessScope" ADD VALUE 'clients_send';
