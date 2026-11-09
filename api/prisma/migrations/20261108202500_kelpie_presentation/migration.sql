CREATE TABLE "kelpie_presentations" (
  "tool_call_id" UUID PRIMARY KEY REFERENCES "tool_calls"("id") ON DELETE CASCADE,
  "run_id" UUID NOT NULL, "thread_id" UUID NOT NULL, "team_id" UUID NOT NULL,
  "organization_id" UUID NOT NULL, "requester_user_id" UUID NOT NULL,
  "owner_issuer" TEXT NOT NULL, "owner_subject" TEXT NOT NULL, "client_id" UUID NOT NULL,
  "device_id" UUID, "status" TEXT NOT NULL DEFAULT 'pending', "expires_at" TIMESTAMP(3) NOT NULL
);
CREATE INDEX "kelpie_presentation_client_expiry"
  ON "kelpie_presentations"("requester_user_id", "team_id", "thread_id", "client_id", "expires_at");
