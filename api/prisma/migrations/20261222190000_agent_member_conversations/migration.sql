-- People of a team can chat one to one with a shared agent an admin opened to
-- them (docs/standards/agent-member-conversations.md). Off for every agent
-- that exists: an admin turns it on.
ALTER TABLE "agents" ADD COLUMN "member_conversations" BOOLEAN NOT NULL DEFAULT false;

-- A recruit whose definition opens it to the team's people starts with it on
-- (`NessieRecruit.memberConversations`). These were hired before the column
-- existed, so they get what a hire today would give them.
UPDATE "agents"
SET "member_conversations" = true
WHERE "recruit_key" IN ('digit', 'lingo', 'atom', 'sage', 'coach', 'basil', 'tick', 'clip', 'atlas')
  AND "agent_kind" = 'shared'
  AND "visibility" = 'team'
  AND "system_managed" = false
  AND "parent_agent_id" IS NULL;
