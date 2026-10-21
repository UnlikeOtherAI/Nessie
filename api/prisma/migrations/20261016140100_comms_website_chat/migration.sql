-- Website chat: the widget behind a `web` Clients endpoint, the visitors who
-- write through it, and the ordered events a visitor's widget polls
-- (docs/plans/2026-10-16-website-chat/api.md → Data).

-- One widget per `web` endpoint. Appearance, intake and limits are validated by
-- `@nessie/schemas` website-chat.ts on every write; answer_space_ids name the
-- endpoint team's knowledge spaces a public run may read, checked at write and
-- again at read, since an array cannot carry foreign keys.
CREATE TABLE "comms_website_chat_widgets" (
    "endpoint_id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "team_id" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "appearance" JSONB NOT NULL,
    "intake" JSONB NOT NULL,
    "limits" JSONB NOT NULL,
    "answer_space_ids" UUID[] NOT NULL DEFAULT ARRAY[]::UUID[],
    "support_agent_id" UUID,
    "crm_identity_user_id" UUID,
    "revision" INTEGER NOT NULL DEFAULT 0,
    "first_seen_at" TIMESTAMP(3),
    "last_seen_at" TIMESTAMP(3),
    "last_seen_origin" TEXT,
    "refused_origin" TEXT,
    "refused_at" TIMESTAMP(3),
    "auto_replies_day" DATE,
    "auto_replies_count" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "comms_website_chat_widgets_pkey" PRIMARY KEY ("endpoint_id"),
    CONSTRAINT "comms_website_chat_widgets_auto_replies_count_chk" CHECK ("auto_replies_count" >= 0)
);

CREATE UNIQUE INDEX "comms_website_chat_widgets_key_key" ON "comms_website_chat_widgets"("key");
CREATE INDEX "comms_website_chat_widgets_organization_id_team_id_idx"
    ON "comms_website_chat_widgets"("organization_id", "team_id");

ALTER TABLE "comms_website_chat_widgets" ADD CONSTRAINT "comms_website_chat_widgets_endpoint_id_fkey"
    FOREIGN KEY ("endpoint_id") REFERENCES "comms_endpoints"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "comms_website_chat_widgets" ADD CONSTRAINT "comms_website_chat_widgets_organization_id_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "comms_website_chat_widgets" ADD CONSTRAINT "comms_website_chat_widgets_team_id_fkey"
    FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE CASCADE ON UPDATE CASCADE;
-- The person a visitor's email is written to the team's CRM as: every DeepCRM
-- call acts for one person, and an unattended intake has none of its own. Set
-- to the widget's creator; cleared if they leave, which stops the capture.
ALTER TABLE "comms_website_chat_widgets" ADD CONSTRAINT "comms_website_chat_widgets_crm_identity_user_id_fkey"
    FOREIGN KEY ("crm_identity_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
-- The team agent "Let Support answer automatically" made from the built-in
-- template; a team's later widgets reuse it rather than making another.
ALTER TABLE "comms_website_chat_widgets" ADD CONSTRAINT "comms_website_chat_widgets_support_agent_id_fkey"
    FOREIGN KEY ("support_agent_id") REFERENCES "agents"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- One row per browser that wrote through a widget. The token is stored hashed;
-- the stream for this visitor is the endpoint's stream whose
-- external_stream_id is visitor_id.
CREATE TABLE "comms_website_chat_visitors" (
    "id" UUID NOT NULL,
    "endpoint_id" UUID NOT NULL,
    "visitor_id" TEXT NOT NULL,
    "token_hash" TEXT NOT NULL,
    "name" TEXT,
    "email" TEXT,
    "consent_accepted_at" TIMESTAMP(3),
    "consent_url" TEXT,
    "first_page_url" TEXT NOT NULL,
    "crm_captured_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "comms_website_chat_visitors_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "comms_website_chat_visitors_endpoint_id_visitor_id_key"
    ON "comms_website_chat_visitors"("endpoint_id", "visitor_id");

ALTER TABLE "comms_website_chat_visitors" ADD CONSTRAINT "comms_website_chat_visitors_endpoint_id_fkey"
    FOREIGN KEY ("endpoint_id") REFERENCES "comms_endpoints"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- What a visitor's widget polls. Every writer inserts while holding the
-- conversation's row lock (`SELECT … FOR UPDATE`) until it commits, so within a
-- conversation the id order is the commit order and an `after=<id>` cursor
-- never skips a row that commits later with a smaller id.
CREATE TABLE "comms_website_chat_events" (
    "id" BIGSERIAL NOT NULL,
    "conversation_id" UUID NOT NULL,
    "message_id" UUID,
    "kind" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "comms_website_chat_events_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "comms_website_chat_events_kind_chk" CHECK ("kind" IN ('message'))
);

CREATE INDEX "comms_website_chat_events_conversation_id_id_idx"
    ON "comms_website_chat_events"("conversation_id", "id");

ALTER TABLE "comms_website_chat_events" ADD CONSTRAINT "comms_website_chat_events_conversation_id_fkey"
    FOREIGN KEY ("conversation_id") REFERENCES "comms_conversations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "comms_website_chat_events" ADD CONSTRAINT "comms_website_chat_events_message_id_fkey"
    FOREIGN KEY ("message_id") REFERENCES "comms_messages"("id") ON DELETE CASCADE ON UPDATE CASCADE;
