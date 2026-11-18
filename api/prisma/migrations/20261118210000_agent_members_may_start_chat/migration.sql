SET lock_timeout = '5s';
SET statement_timeout = '120s';

-- Whether a team's members may start their own one-to-one conversation with
-- an agent (docs/standards/agent-ownership.md, "Members may start a chat").
-- Off for every existing agent: nothing is backfilled, so no agent and no
-- team changes until somebody who may edit an agent turns it on, or a hire
-- whose package declares it makes a new one.
ALTER TABLE "agents" ADD COLUMN "members_may_start_chat" BOOLEAN NOT NULL DEFAULT false;
