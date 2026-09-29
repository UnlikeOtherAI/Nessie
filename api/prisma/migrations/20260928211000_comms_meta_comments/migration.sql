-- Public comments on connected Facebook Pages and Instagram accounts
-- (docs/plans/2026-09-28-comms/event-triggers.md §8). A new table only: the
-- previous release's client never reads it during a blue-green swap.

-- CreateTable
CREATE TABLE "comms_meta_comments" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "endpoint_id" UUID NOT NULL,
    "connection_id" UUID NOT NULL,
    "provider" "CommsEndpointProvider" NOT NULL,
    "external_post_id" TEXT NOT NULL,
    "external_comment_id" TEXT,
    "parent_comment_id" TEXT,
    "author_external_id" TEXT NOT NULL,
    "author_name" TEXT,
    "text" TEXT NOT NULL,
    "permalink" TEXT,
    "by_page" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL,
    "received_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "edited_at" TIMESTAMP(3),
    "hidden_at" TIMESTAMP(3),
    "removed_at" TIMESTAMP(3),
    "answered_at" TIMESTAMP(3),
    "author_agent_id" UUID,
    "sent_by_user_id" UUID,
    "send_key" UUID,
    "delivery_state" "CommsDeliveryState",
    "delivery_error_code" TEXT,
    "dispatched_at" TIMESTAMP(3),

    CONSTRAINT "comms_meta_comments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "comms_meta_comments_send_key_key" ON "comms_meta_comments"("send_key");

-- CreateIndex
CREATE INDEX "comms_meta_comments_endpoint_id_external_post_id_created_at_idx" ON "comms_meta_comments"("endpoint_id", "external_post_id", "created_at");

-- CreateIndex
CREATE INDEX "comms_meta_comments_endpoint_id_answered_at_created_at_idx" ON "comms_meta_comments"("endpoint_id", "answered_at", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "comms_meta_comments_endpoint_id_external_comment_id_key" ON "comms_meta_comments"("endpoint_id", "external_comment_id");

-- AddForeignKey
ALTER TABLE "comms_meta_comments" ADD CONSTRAINT "comms_meta_comments_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "comms_meta_comments" ADD CONSTRAINT "comms_meta_comments_endpoint_id_fkey" FOREIGN KEY ("endpoint_id") REFERENCES "comms_endpoints"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "comms_meta_comments" ADD CONSTRAINT "comms_meta_comments_connection_id_fkey" FOREIGN KEY ("connection_id") REFERENCES "comms_meta_page_connections"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- A reply Nessie sent is the account's own and names who wrote it: its agent,
-- or its person. Prisma cannot express a CHECK, so it lives only here.
ALTER TABLE "comms_meta_comments" ADD CONSTRAINT "comms_meta_comments_send_chk" CHECK (
  "send_key" IS NULL
  OR ("by_page" = true AND ("author_agent_id" IS NOT NULL OR "sent_by_user_id" IS NOT NULL))
);
