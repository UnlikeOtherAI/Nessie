-- iMessage on a Mac (docs/standards/imessage.md). One row per computer whose
-- pairing owner switched it on at least once; the Mac's own report and the
-- health transition it raised live beside the switch.
ALTER TYPE "UserAlertKind" ADD VALUE IF NOT EXISTS 'executor_imessage';

CREATE TABLE "executor_imessages" (
    "executor_id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "team_id" UUID NOT NULL,
    "owner_user_id" UUID NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "enabled_at" TIMESTAMP(3),
    "machine_state" TEXT,
    "machine_state_at" TIMESTAMP(3),
    "last_delivered_at" TIMESTAMP(3),
    "health_reason" TEXT,
    "health_revision" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "executor_imessages_pkey" PRIMARY KEY ("executor_id"),
    CONSTRAINT "executor_imessages_machine_state_check" CHECK ("machine_state" IS NULL OR "machine_state" IN (
      'off', 'ready', 'needs_full_disk_access', 'needs_automation', 'messages_not_signed_in')),
    CONSTRAINT "executor_imessages_health_reason_check" CHECK ("health_reason" IS NULL OR "health_reason" IN (
      'needs_full_disk_access', 'needs_automation', 'messages_not_signed_in')),
    CONSTRAINT "executor_imessages_health_revision_check" CHECK ("health_revision" >= 0),
    CONSTRAINT "executor_imessages_enabled_at_check" CHECK (NOT "enabled" OR "enabled_at" IS NOT NULL)
);

CREATE INDEX "executor_imessages_owner_user_id_idx" ON "executor_imessages"("owner_user_id");

ALTER TABLE "executor_imessages" ADD CONSTRAINT "executor_imessages_executor_id_fkey"
  FOREIGN KEY ("executor_id") REFERENCES "executors"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- An address the owner approved a first agent-sent iMessage to. Later
-- messages to it need no approval, like an address that wrote to them first.
CREATE TABLE "executor_imessage_recipients" (
    "executor_id" UUID NOT NULL,
    "handle" TEXT NOT NULL,
    "approved_by_user_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "executor_imessage_recipients_pkey" PRIMARY KEY ("executor_id", "handle")
);

ALTER TABLE "executor_imessage_recipients" ADD CONSTRAINT "executor_imessage_recipients_executor_id_fkey"
  FOREIGN KEY ("executor_id") REFERENCES "executor_imessages"("executor_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- The owner's switch rides the heartbeat answer; ring the heartbeat when it
-- changes so the Mac hears it within a second rather than at its next beat.
CREATE FUNCTION nessie_executor_imessage_wake() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM nessie_executor_daemon_wake(NEW.executor_id, 'heartbeat', false);
  RETURN NULL;
END $$;

CREATE TRIGGER executor_imessages_daemon_wake AFTER INSERT ON "executor_imessages"
FOR EACH ROW EXECUTE FUNCTION nessie_executor_imessage_wake();
CREATE TRIGGER executor_imessages_switch_daemon_wake AFTER UPDATE OF "enabled", "enabled_at" ON "executor_imessages"
FOR EACH ROW WHEN (OLD."enabled" IS DISTINCT FROM NEW."enabled" OR OLD."enabled_at" IS DISTINCT FROM NEW."enabled_at")
EXECUTE FUNCTION nessie_executor_imessage_wake();
