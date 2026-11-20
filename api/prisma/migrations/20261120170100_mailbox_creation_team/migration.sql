-- A threadless enqueue has no conversation from which a retry can recover its team.
ALTER TABLE "agent_mailbox_messages" ADD COLUMN "creation_team_id" UUID;
