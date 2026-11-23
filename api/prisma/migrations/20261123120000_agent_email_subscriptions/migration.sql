-- A person who asked an agent to email them. Only that person switches it on
-- or off; their address is read live from the team's directory at each send
-- and never stored here.
CREATE TABLE "agent_email_subscriptions" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "team_id" UUID NOT NULL,
    "agent_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "agent_email_subscriptions_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "agent_email_subscriptions_agent_id_user_id_key" ON "agent_email_subscriptions"("agent_id", "user_id");
CREATE INDEX "agent_email_subscriptions_team_id_agent_id_idx" ON "agent_email_subscriptions"("team_id", "agent_id");

ALTER TABLE "agent_email_subscriptions" ADD CONSTRAINT "agent_email_subscriptions_agent_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "agents"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "agent_email_subscriptions" ADD CONSTRAINT "agent_email_subscriptions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
