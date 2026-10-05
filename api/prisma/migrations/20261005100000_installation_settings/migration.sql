-- One row per installation-wide setting. No tenant column: read by every
-- organisation's resolver, written only by the instance operator. It sits
-- above the scoped_settings cascade because every scoped_settings row carries
-- an organisation, which the installation has none of.
CREATE TABLE "installation_settings" (
  "key" TEXT NOT NULL,
  "value" JSONB,
  "locked" BOOLEAN NOT NULL DEFAULT false,
  "updated_by_user_id" UUID NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "installation_settings_pkey" PRIMARY KEY ("key")
);
