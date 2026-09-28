-- Append-only operational decision trail and an immutable CRM provider account identity.
CREATE TYPE "CommsActivityKind" AS ENUM (
  'no_reply_needed', 'reply_required', 'claimed', 'assigned', 'state_changed',
  'endpoint_enrolled', 'grant_changed', 'monitor_changed', 'sender_activated'
);

CREATE TABLE "comms_activities" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "endpoint_id" UUID,
  "conversation_id" UUID,
  "message_id" UUID,
  "actor_user_id" UUID NOT NULL,
  "kind" "CommsActivityKind" NOT NULL,
  "detail" JSONB NOT NULL DEFAULT '{}',
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "comms_activities_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "comms_activities_scope_check" CHECK (
    "conversation_id" IS NOT NULL OR "endpoint_id" IS NOT NULL
  )
);

CREATE INDEX "comms_activities_conversation_id_created_at_idx"
  ON "comms_activities"("conversation_id", "created_at");
CREATE INDEX "comms_activities_endpoint_id_created_at_idx"
  ON "comms_activities"("endpoint_id", "created_at");

ALTER TABLE "comms_activities" ADD CONSTRAINT "comms_activities_organization_id_fkey"
  FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "comms_activities" ADD CONSTRAINT "comms_activities_endpoint_id_fkey"
  FOREIGN KEY ("endpoint_id") REFERENCES "comms_endpoints"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "comms_activities" ADD CONSTRAINT "comms_activities_conversation_id_fkey"
  FOREIGN KEY ("conversation_id") REFERENCES "comms_conversations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "comms_crm_authorities" ADD COLUMN "provider_account_id" TEXT;
