-- Native app delta caching:
-- 1. Track Message.updated_at for scrolled-view delta updates (edits, deletes,
--    reactions, replies, attachments, and disclosure grant changes).
-- 2. Store encrypted, principal+team-scoped JSON snapshots for multi-replica
--    native HTTP delta patches.
--
-- Note: ADD COLUMN ... DEFAULT CURRENT_TIMESTAMP populates existing rows in O(1)
-- metadata without rewriting the table or firing z_project_archive_read_only.
-- The concurrent index is created in its own single-statement migration.

SET lock_timeout = '5s';

ALTER TABLE "messages"
  ADD COLUMN IF NOT EXISTS "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- Allow updated_at-only touches (such as revoking a disclosure grant in an
-- archived project) while keeping all content/metadata writes blocked.
DROP TRIGGER IF EXISTS z_project_archive_read_only ON "messages";
DROP TRIGGER IF EXISTS z_project_archive_read_only_update ON "messages";
CREATE TRIGGER z_project_archive_read_only
  BEFORE INSERT OR DELETE ON "messages"
  FOR EACH ROW
  EXECUTE FUNCTION public.reject_archived_project_content();

CREATE TRIGGER z_project_archive_read_only_update
  BEFORE UPDATE ON "messages"
  FOR EACH ROW
  WHEN ((to_jsonb(OLD) - 'updated_at') IS DISTINCT FROM (to_jsonb(NEW) - 'updated_at'))
  EXECUTE FUNCTION public.reject_archived_project_content();

-- Keep updated_at advancing even when an older replica updates messages during
-- a blue-green rollout.
CREATE OR REPLACE FUNCTION public.bump_message_updated_at() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW."updated_at" := clock_timestamp();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS messages_bump_updated_at ON "messages";
CREATE TRIGGER messages_bump_updated_at
  BEFORE UPDATE ON "messages"
  FOR EACH ROW
  WHEN ((to_jsonb(OLD) - 'updated_at') IS DISTINCT FROM (to_jsonb(NEW) - 'updated_at'))
  EXECUTE FUNCTION public.bump_message_updated_at();

CREATE OR REPLACE FUNCTION public.touch_message_updated_at() RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  old_id uuid;
  new_id uuid;
BEGIN
  old_id := CASE WHEN TG_OP IN ('DELETE', 'UPDATE') THEN OLD.message_id ELSE NULL END;
  new_id := CASE WHEN TG_OP IN ('INSERT', 'UPDATE') THEN NEW.message_id ELSE NULL END;
  IF old_id IS NOT NULL AND (new_id IS NULL OR old_id <> new_id) THEN
    UPDATE "messages" SET "updated_at" = clock_timestamp() WHERE "id" = old_id;
  END IF;
  IF new_id IS NOT NULL THEN
    UPDATE "messages" SET "updated_at" = clock_timestamp() WHERE "id" = new_id;
  END IF;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS message_reactions_touch_message_updated_at ON "message_reactions";
CREATE TRIGGER message_reactions_touch_message_updated_at
  AFTER INSERT OR DELETE ON "message_reactions"
  FOR EACH ROW
  EXECUTE FUNCTION public.touch_message_updated_at();

-- pg_trigger_depth() = 0 prevents nested UPDATE on messages when the existing
-- BEFORE UPDATE OF content trigger revokes disclosure_grants in the same statement.
DROP TRIGGER IF EXISTS disclosure_grants_touch_message_updated_at ON "disclosure_grants";
CREATE TRIGGER disclosure_grants_touch_message_updated_at
  AFTER INSERT OR UPDATE OR DELETE ON "disclosure_grants"
  FOR EACH ROW
  WHEN (pg_trigger_depth() = 0)
  EXECUTE FUNCTION public.touch_message_updated_at();

DROP TRIGGER IF EXISTS attachments_touch_message_updated_at ON "attachments";
CREATE TRIGGER attachments_touch_message_updated_at
  AFTER INSERT OR DELETE OR UPDATE OF "message_id" ON "attachments"
  FOR EACH ROW
  EXECUTE FUNCTION public.touch_message_updated_at();

CREATE TABLE IF NOT EXISTS "native_delta_snapshots" (
  "id" UUID NOT NULL,
  "scope_hash" TEXT NOT NULL,
  "request_hash" TEXT NOT NULL,
  "content_hash" TEXT NOT NULL,
  "payload" TEXT NOT NULL,
  "byte_size" INTEGER NOT NULL,
  "expires_at" TIMESTAMP(3) NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "native_delta_snapshots_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "native_delta_snapshots_scope_request_content_key"
  ON "native_delta_snapshots"("scope_hash", "request_hash", "content_hash");

CREATE INDEX IF NOT EXISTS "native_delta_snapshots_scope_request_idx"
  ON "native_delta_snapshots"("scope_hash", "request_hash");

CREATE INDEX IF NOT EXISTS "native_delta_snapshots_expires_at_idx"
  ON "native_delta_snapshots"("expires_at");
