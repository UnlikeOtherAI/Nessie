-- Conversations with an agent, organised by what they are about
-- (docs/plans/2026-12-17-agent-conversation-organisation.md → "Data").
--
-- Listed in deploy-incompatible-migrations.json: an old worker cancels a run
-- that is not in its trigger's target thread, so old and new code must never
-- run together. Adding `threads.work_kind` rewrites `threads` once while
-- nothing runs.

-- A thread and its room, as one key, so a column pair can say "this thread,
-- in this room".
ALTER TABLE "threads" ADD CONSTRAINT "threads_id_channel_id_key" UNIQUE ("id", "channel_id");

-- Where a trigger's runs happen, when that is not its target: a conversation
-- in the same room. Null means at the target, as before.
ALTER TABLE "agent_triggers" ADD COLUMN "report_thread_id" UUID;

-- MATCH SIMPLE skips a key with a NULL in it, so without the CHECK a row with
-- no target room could name a thread in any room.
ALTER TABLE "agent_triggers" ADD CONSTRAINT "agent_triggers_report_thread_room_check"
  CHECK ("report_thread_id" IS NULL OR "target_channel_id" IS NOT NULL);

-- Always the target's own room. A deleted conversation clears only the route:
-- the trigger keeps its target. NO ACTION on update: threads never change room.
ALTER TABLE "agent_triggers" ADD CONSTRAINT "agent_triggers_report_thread_fkey"
  FOREIGN KEY ("report_thread_id", "target_channel_id") REFERENCES "threads"("id", "channel_id")
  ON UPDATE NO ACTION ON DELETE SET NULL ("report_thread_id");

-- "What reports into this conversation", and the delete cascade's lookup.
CREATE INDEX "agent_triggers_report_thread_idx" ON "agent_triggers" ("report_thread_id")
  WHERE "report_thread_id" IS NOT NULL;

-- The route belongs to the destination it was opened for. A writer that moves
-- the target without naming a new report thread, and a schedule whose target
-- thread is its input (`skipWhenEmpty`), lose it here, so no writer can forget.
-- An UPDATE that changes the target and names a different report thread in the
-- same statement keeps it: that is the destination edit opening a fresh
-- conversation for the new target.
CREATE FUNCTION "agent_trigger_report_thread_follows_target"() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."report_thread_id" IS NULL THEN
    RETURN NEW;
  END IF;
  IF NEW."config" -> 'skipWhenEmpty' = 'true'::jsonb THEN
    NEW."report_thread_id" := NULL;
  ELSIF TG_OP = 'UPDATE'
    AND ROW(NEW."target_channel_id", NEW."target_thread_id")
      IS DISTINCT FROM ROW(OLD."target_channel_id", OLD."target_thread_id")
    AND NEW."report_thread_id" IS NOT DISTINCT FROM OLD."report_thread_id" THEN
    NEW."report_thread_id" := NULL;
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER "agent_triggers_report_thread_follows_target"
  BEFORE INSERT OR UPDATE OF "report_thread_id", "target_channel_id", "target_thread_id", "config"
  ON "agent_triggers"
  FOR EACH ROW EXECUTE FUNCTION "agent_trigger_report_thread_follows_target"();

-- The thread one occurrence was given when it was first queued: an admission
-- fact, so it is written once. NO ACTION on update: thread ids never change.
ALTER TABLE "agent_trigger_deliveries" ADD COLUMN "run_thread_id" UUID;
ALTER TABLE "agent_trigger_deliveries" ADD CONSTRAINT "agent_trigger_deliveries_run_thread_id_fkey"
  FOREIGN KEY ("run_thread_id") REFERENCES "threads"("id") ON UPDATE NO ACTION ON DELETE SET NULL;

-- Null to a value once, then never another value. Only the foreign key's
-- ON DELETE SET NULL may clear it, which it does after the thread is gone.
CREATE FUNCTION "agent_trigger_delivery_run_thread_written_once"() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."run_thread_id" IS NULL OR NEW."run_thread_id" IS NOT DISTINCT FROM OLD."run_thread_id" THEN
    RETURN NEW;
  END IF;
  IF NEW."run_thread_id" IS NULL
    AND NOT EXISTS (SELECT 1 FROM "threads" WHERE "id" = OLD."run_thread_id") THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'agent_trigger_deliveries.run_thread_id is written once'
    USING ERRCODE = 'check_violation', TABLE = 'agent_trigger_deliveries', COLUMN = 'run_thread_id';
END $$;

CREATE TRIGGER "agent_trigger_deliveries_run_thread_written_once"
  BEFORE UPDATE OF "run_thread_id" ON "agent_trigger_deliveries"
  FOR EACH ROW EXECUTE FUNCTION "agent_trigger_delivery_run_thread_written_once"();
-- Deleting a thread looks its occurrences up; most rows have none.
CREATE INDEX "agent_trigger_deliveries_run_thread_idx" ON "agent_trigger_deliveries" ("run_thread_id")
  WHERE "run_thread_id" IS NOT NULL;

-- The conversation a source without a trigger thread of its own reports into.
CREATE TABLE "agent_conversation_bindings" (
  "id" UUID NOT NULL,
  "channel_id" UUID NOT NULL,
  "agent_id" UUID NOT NULL,
  "thread_id" UUID NOT NULL,
  "kind" TEXT NOT NULL,
  "project_id" UUID,
  "workflow_installation_id" UUID,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "agent_conversation_bindings_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "agent_conversation_bindings_kind_check"
    CHECK ("kind" IN ('project', 'workflow', 'crm_watches', 'newsletter_subscribers')),
  CONSTRAINT "agent_conversation_bindings_project_check" CHECK (("kind" = 'project') = ("project_id" IS NOT NULL)),
  CONSTRAINT "agent_conversation_bindings_workflow_check"
    CHECK (("kind" = 'workflow') = ("workflow_installation_id" IS NOT NULL)),
  -- One conversation per source in one DM with one agent: the key the
  -- find-or-create's advisory lock is taken on.
  CONSTRAINT "agent_conversation_bindings_source_key"
    UNIQUE NULLS NOT DISTINCT ("channel_id", "agent_id", "kind", "project_id", "workflow_installation_id"),
  CONSTRAINT "agent_conversation_bindings_channel_id_fkey" FOREIGN KEY ("channel_id")
    REFERENCES "channels"("id") ON UPDATE CASCADE ON DELETE CASCADE,
  CONSTRAINT "agent_conversation_bindings_agent_id_fkey" FOREIGN KEY ("agent_id")
    REFERENCES "agents"("id") ON UPDATE CASCADE ON DELETE CASCADE,
  -- Always a thread of the binding's own room.
  CONSTRAINT "agent_conversation_bindings_thread_fkey" FOREIGN KEY ("thread_id", "channel_id")
    REFERENCES "threads"("id", "channel_id") ON UPDATE NO ACTION ON DELETE CASCADE,
  CONSTRAINT "agent_conversation_bindings_project_id_fkey" FOREIGN KEY ("project_id")
    REFERENCES "projects"("id") ON UPDATE CASCADE ON DELETE CASCADE,
  CONSTRAINT "agent_conversation_bindings_workflow_installation_id_fkey" FOREIGN KEY ("workflow_installation_id")
    REFERENCES "workflow_installations_v2"("id") ON UPDATE CASCADE ON DELETE CASCADE
);

CREATE INDEX "agent_conversation_bindings_thread_id_idx" ON "agent_conversation_bindings" ("thread_id");
CREATE INDEX "agent_conversation_bindings_agent_id_idx" ON "agent_conversation_bindings" ("agent_id");
CREATE INDEX "agent_conversation_bindings_project_id_idx" ON "agent_conversation_bindings" ("project_id");
CREATE INDEX "agent_conversation_bindings_workflow_installation_id_idx"
  ON "agent_conversation_bindings" ("workflow_installation_id");

-- What kind of workspace a thread is, from the marker its one writer stores:
-- an internal-event subject thread (`internal-event-subject-thread.ts`), a
-- ticket's work thread (`ticket-work-thread.ts`), a document's review thread
-- (`document-trigger-run.ts`). Computed, so it needs no backfill and no writer
-- can miss it. NULL for every ordinary conversation.
ALTER TABLE "threads" ADD COLUMN "work_kind" TEXT GENERATED ALWAYS AS (CASE
  WHEN jsonb_typeof("metadata") <> 'object' THEN NULL
  WHEN "metadata" ? 'internalEvent' THEN 'event'
  WHEN "metadata" ? 'triggerId' AND "metadata" ? 'taskId' THEN 'ticket'
  WHEN "metadata" ? 'triggerId' AND "metadata" ? 'pageId' THEN 'document'
END) STORED;

-- A conversation is listed, ordered and counted by its newest message the feed
-- draws (`feedVisibleMessageSql`). The predicate is the same text, literal for
-- literal, so the planner can use this for "newest visible message of a
-- thread" and for "has anything visible been said" without stepping over a
-- silent schedule's hidden kickoffs. `test/feed-visible-message-db.test.ts`
-- holds the two to one list of notices and kinds.
CREATE INDEX "messages_feed_visible_thread_created_idx"
  ON "messages" ("thread_id", "created_at" DESC, "id" DESC)
  WHERE "deleted_at" IS NULL
    AND ("role" <> 'system'
      OR ("metadata" ->> 'channelAccess') IN ('requested', 'requestClosed', 'granted')
      OR (("metadata" -> 'ticketWorkEvent') ->> 'kind') IN ('woken', 'stopped', 'document_woken', 'reminder_cancelled'));

-- One agent DM's conversations, newest first, workspaces left out: the list
-- a DM's own column and the Channels tree read.
CREATE INDEX "threads_channel_agent_conversations_idx"
  ON "threads" ("channel_id", "agent_id", "updated_at" DESC, "id" DESC)
  WHERE "work_kind" IS NULL AND "agent_id" IS NOT NULL;

-- The Tickets tab: one agent's work in one project.
CREATE INDEX "agent_ticket_work_agent_id_project_id_idx" ON "agent_ticket_work" ("agent_id", "project_id");

-- A keyed move's receipt (`requestConversationMove`): what the first attempt
-- moved and kept behind, from where and to where, so a repeat of the same
-- request answers the same and writes nothing, and the same key with other
-- input is refused. Scoped by person and key. It goes with its room; a
-- destination deleted since leaves the receipt without one, which a repeat
-- reads as a missing destination.
CREATE TABLE "agent_conversation_move_receipts" (
  "user_id" UUID NOT NULL,
  "key" TEXT NOT NULL,
  "input_hash" CHAR(64) NOT NULL,
  "channel_id" UUID NOT NULL,
  "agent_id" UUID NOT NULL,
  "thread_id" UUID,
  "created" BOOLEAN NOT NULL,
  "moved" JSONB NOT NULL,
  "kept_behind" JSONB NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "agent_conversation_move_receipts_pkey" PRIMARY KEY ("user_id", "key"),
  CONSTRAINT "agent_conversation_move_receipts_user_id_fkey" FOREIGN KEY ("user_id")
    REFERENCES "users"("id") ON UPDATE CASCADE ON DELETE CASCADE,
  CONSTRAINT "agent_conversation_move_receipts_channel_id_fkey" FOREIGN KEY ("channel_id")
    REFERENCES "channels"("id") ON UPDATE CASCADE ON DELETE CASCADE,
  CONSTRAINT "agent_conversation_move_receipts_agent_id_fkey" FOREIGN KEY ("agent_id")
    REFERENCES "agents"("id") ON UPDATE CASCADE ON DELETE CASCADE,
  CONSTRAINT "agent_conversation_move_receipts_thread_id_fkey" FOREIGN KEY ("thread_id")
    REFERENCES "threads"("id") ON UPDATE CASCADE ON DELETE SET NULL
);

-- The cascades' lookups.
CREATE INDEX "agent_conversation_move_receipts_channel_id_idx" ON "agent_conversation_move_receipts" ("channel_id");
CREATE INDEX "agent_conversation_move_receipts_agent_id_idx" ON "agent_conversation_move_receipts" ("agent_id");
CREATE INDEX "agent_conversation_move_receipts_thread_id_idx" ON "agent_conversation_move_receipts" ("thread_id");
