-- An inbound call may need verification guidance before any agent is selected.
ALTER TABLE "phone_calls" ALTER COLUMN "agent_id" DROP NOT NULL;
