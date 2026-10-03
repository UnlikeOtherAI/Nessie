-- The per-agent memory switch (docs/standards/agent-memories.md). Off by default.
ALTER TABLE "agents" ADD COLUMN "memory_enabled" BOOLEAN NOT NULL DEFAULT false;
