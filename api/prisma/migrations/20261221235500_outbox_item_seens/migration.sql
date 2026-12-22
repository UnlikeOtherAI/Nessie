-- Per-user seen tracking for Clients Outbox items across platforms.
CREATE TABLE IF NOT EXISTS "outbox_item_seens" (
    "item_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "seen_content_version" INTEGER NOT NULL DEFAULT 1,
    "seen_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "outbox_item_seens_pkey" PRIMARY KEY ("item_id", "user_id"),
    CONSTRAINT "outbox_item_seens_version_check" CHECK ("seen_content_version" > 0)
);

CREATE INDEX IF NOT EXISTS "outbox_item_seens_user_id_item_id_idx"
    ON "outbox_item_seens"("user_id", "item_id");

ALTER TABLE "outbox_item_seens"
    ADD CONSTRAINT "outbox_item_seens_item_id_fkey"
    FOREIGN KEY ("item_id") REFERENCES "outbox_items"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;
