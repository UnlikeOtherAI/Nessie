CREATE TABLE "channel_webhooks" (
    "id" UUID NOT NULL,
    "channel_id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "token_hash" TEXT NOT NULL,
    "token_hint" TEXT NOT NULL,
    "created_by_user_id" UUID,
    "last_used_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "channel_webhooks_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "channel_webhooks_token_hash_key" ON "channel_webhooks"("token_hash");
CREATE INDEX "channel_webhooks_channel_id_idx" ON "channel_webhooks"("channel_id");
CREATE INDEX "channel_webhooks_created_by_user_id_idx" ON "channel_webhooks"("created_by_user_id");

ALTER TABLE "channel_webhooks" ADD CONSTRAINT "channel_webhooks_channel_id_fkey"
    FOREIGN KEY ("channel_id") REFERENCES "channels"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "channel_webhooks" ADD CONSTRAINT "channel_webhooks_organization_id_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "channel_webhooks" ADD CONSTRAINT "channel_webhooks_created_by_user_id_fkey"
    FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
