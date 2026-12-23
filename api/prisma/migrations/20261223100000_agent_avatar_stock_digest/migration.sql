-- Which shipped picture a recruit's stock portrait is a copy of
-- (docs/standards/agent-portraits.md, "Stock portraits"). Null for every
-- portrait that exists: the reconcile job that follows this migration gives
-- each recruit's stock copy the picture that ships today and records it.
ALTER TABLE "agents" ADD COLUMN "avatar_stock_digest" TEXT;
