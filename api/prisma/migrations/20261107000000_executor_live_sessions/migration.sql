-- Live coding sessions (docs/executor-protocol/live-sessions.md). Additive
-- only: every column is nullable and unread by the previous release, and the
-- triggers only notify a channel the previous release never listens on.

-- What each session waits on its owner for, as its latest report summarised
-- it (`ExecutorSessionPendingSummary`): all four set, or none.
ALTER TABLE "executor_host_sessions"
  ADD COLUMN "pending_kind" TEXT,
  ADD COLUMN "pending_count" INTEGER,
  ADD COLUMN "pending_answerable" BOOLEAN,
  ADD COLUMN "pending_since" TIMESTAMP(3),
  ADD CONSTRAINT "executor_host_sessions_pending_check" CHECK (
    ("pending_kind" IS NULL AND "pending_count" IS NULL AND "pending_answerable" IS NULL
      AND "pending_since" IS NULL)
    OR ("pending_kind" IN ('approval', 'question', 'secret') AND "pending_count" BETWEEN 1 AND 16
      AND "pending_answerable" IS NOT NULL AND "pending_since" IS NOT NULL)
  );

-- An answer names the request it answers. A secret answer's value is sealed
-- apart from the action payload and erased once handed over or expired.
ALTER TABLE "executor_session_actions"
  ADD COLUMN "request_id" TEXT,
  ADD COLUMN "sealed_secret" BYTEA,
  ADD COLUMN "secret_key_version" TEXT;

-- One open answer per request: a second answer while one is waiting, accepted
-- or of unknown outcome is refused. A failed or expired answer frees it.
CREATE UNIQUE INDEX "executor_session_actions_open_answer_key"
  ON "executor_session_actions" ("executor_id", "session_id", "request_id")
  WHERE "request_id" IS NOT NULL AND "state" IN ('pending', 'accepted', 'outcome_unknown');

-- A session's alerts for its owner: it waits on them, or a turn ended, failed
-- or closed. The row names its session so the bell can revalidate a wait
-- against the session's live state; deleting the session deletes its alerts.
--
-- `user_alerts` is written by every mention, so as in
-- `20261103100000_executor_folder_sync_alerts` the column is catalog-only, the
-- foreign key is added NOT VALID, `20261107000200_*` validates it and
-- `20261107000100_*` builds its index CONCURRENTLY.
ALTER TYPE "UserAlertKind" ADD VALUE IF NOT EXISTS 'executor_session';

ALTER TABLE "user_alerts" ADD COLUMN "executor_session_id" UUID;

ALTER TABLE "user_alerts" ADD CONSTRAINT "user_alerts_executor_session_fkey"
  FOREIGN KEY ("executor_id", "executor_session_id")
  REFERENCES "executor_host_sessions"("executor_id", "session_id")
  ON DELETE CASCADE ON UPDATE CASCADE NOT VALID;

-- The daemon doorbell. Each fact an executor must act on wakes whichever API
-- replica holds its socket, whoever wrote it — the API, the worker or a
-- migration — at commit. The payload names the executor and a topic, never
-- what changed; the daemon runs its own signed exchange to find out.
CREATE FUNCTION nessie_executor_daemon_wake(executor uuid, topic text, viewer boolean)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_notify('nessie_executor_daemon_wake', json_build_object(
    'executorId', executor, 'topics', json_build_array(topic), 'viewer', viewer)::text);
END $$;

-- A command was dispatched to the executor, or its cancellation requested.
CREATE FUNCTION nessie_executor_command_wake() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM nessie_executor_daemon_wake(b.executor_id, 'commands', false)
  FROM executor_bindings b WHERE b.id = NEW.binding_id;
  RETURN NULL;
END $$;

CREATE TRIGGER executor_commands_daemon_wake AFTER INSERT ON "executor_commands"
FOR EACH ROW EXECUTE FUNCTION nessie_executor_command_wake();
CREATE TRIGGER executor_commands_cancel_daemon_wake AFTER UPDATE OF "cancel_requested_at" ON "executor_commands"
FOR EACH ROW WHEN (OLD."cancel_requested_at" IS NULL AND NEW."cancel_requested_at" IS NOT NULL)
EXECUTE FUNCTION nessie_executor_command_wake();

-- A coding-session close was requested: its list rides the heartbeat response.
CREATE FUNCTION nessie_executor_close_wake() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM nessie_executor_daemon_wake(NEW.executor_id, 'heartbeat', false);
  RETURN NULL;
END $$;

CREATE TRIGGER executor_coding_session_close_daemon_wake AFTER INSERT ON "executor_coding_session_close_requests"
FOR EACH ROW EXECUTE FUNCTION nessie_executor_close_wake();

-- A person sent input, interrupted or answered a request.
CREATE FUNCTION nessie_executor_session_action_wake() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM nessie_executor_daemon_wake(NEW.executor_id, 'session_views', false);
  RETURN NULL;
END $$;

CREATE TRIGGER executor_session_actions_daemon_wake AFTER INSERT ON "executor_session_actions"
FOR EACH ROW EXECUTE FUNCTION nessie_executor_session_action_wake();

-- A viewer opened a session's page, or kept it open. Every read moves
-- `requested_until` to thirty seconds ahead, so a read within a second of the
-- last one moves it less than a second and rings nothing: at most one wake a
-- second per session, and the socket coalesces them per executor.
CREATE FUNCTION nessie_executor_session_view_wake() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM nessie_executor_daemon_wake(NEW.executor_id, 'session_views', true);
  RETURN NULL;
END $$;

CREATE TRIGGER executor_host_sessions_view_daemon_wake AFTER UPDATE OF "requested_until" ON "executor_host_sessions"
FOR EACH ROW WHEN (NEW."requested_until" > OLD."requested_until" + interval '1 second')
EXECUTE FUNCTION nessie_executor_session_view_wake();
