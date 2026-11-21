ALTER TABLE "mailbox_signature_settings"
  ALTER COLUMN "enabled" DROP NOT NULL,
  ALTER COLUMN "enabled" DROP DEFAULT;
