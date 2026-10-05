ALTER TABLE "agent_listing_installs" ADD COLUMN "include_learned" BOOLEAN NOT NULL DEFAULT false;

CREATE UNIQUE INDEX "thoughts_agent_store_item_key"
ON "thoughts" ("owner_id", ("metadata"->'store'->>'itemId'))
WHERE "metadata"->>'memory_origin' = 'agent_store_install';
