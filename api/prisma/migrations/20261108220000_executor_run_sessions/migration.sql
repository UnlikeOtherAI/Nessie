-- Sessions and concurrent commands (docs/sessions-and-concurrency.md,
-- contract §11). Additive only: the previous release never reads the new
-- table or columns, and the triggers only write rows it does not know.

-- One agent run's work on one computer. `run_id` is the root of the run's
-- continuation chain, so a run that parks and resumes keeps its session.
CREATE TABLE "executor_run_sessions" (
  "id" UUID NOT NULL,
  "executor_id" UUID NOT NULL,
  "run_id" UUID NOT NULL,
  "actor_user_id" UUID,
  "lease_id" UUID,
  "opened_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "closed_at" TIMESTAMP(3),
  "close_reason" TEXT,
  "close_delivered_at" TIMESTAMP(3),
  CONSTRAINT "executor_run_sessions_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "executor_run_sessions_close_check" CHECK (
    ("closed_at" IS NULL AND "close_reason" IS NULL AND "close_delivered_at" IS NULL)
    OR ("closed_at" IS NOT NULL AND "close_reason" ~ '^[a-z][a-z_]{0,63}$')
  )
);

ALTER TABLE "executor_run_sessions" ADD CONSTRAINT "executor_run_sessions_executor_id_fkey"
  FOREIGN KEY ("executor_id") REFERENCES "executors"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "executor_run_sessions" ADD CONSTRAINT "executor_run_sessions_run_id_fkey"
  FOREIGN KEY ("run_id") REFERENCES "runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "executor_run_sessions" ADD CONSTRAINT "executor_run_sessions_actor_user_id_fkey"
  FOREIGN KEY ("actor_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "executor_run_sessions" ADD CONSTRAINT "executor_run_sessions_lease_id_fkey"
  FOREIGN KEY ("lease_id") REFERENCES "executor_conversation_leases"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- At most one open session per run chain and computer.
CREATE UNIQUE INDEX "executor_run_sessions_open_key"
  ON "executor_run_sessions" ("run_id", "executor_id") WHERE "closed_at" IS NULL;
CREATE INDEX "executor_run_sessions_executor_id_closed_at_idx" ON "executor_run_sessions" ("executor_id", "closed_at");
CREATE INDEX "executor_run_sessions_run_id_idx" ON "executor_run_sessions" ("run_id");
CREATE INDEX "executor_run_sessions_lease_id_idx" ON "executor_run_sessions" ("lease_id");

-- Each command names its session; the daemon's last poll says what it waits for.
ALTER TABLE "executor_commands"
  ADD COLUMN "run_session_id" UUID,
  ADD COLUMN "daemon_waiting_for" TEXT,
  ADD CONSTRAINT "executor_commands_daemon_waiting_for_check"
    CHECK ("daemon_waiting_for" IS NULL OR "daemon_waiting_for" IN ('start', 'owner'));
ALTER TABLE "executor_commands" ADD CONSTRAINT "executor_commands_run_session_id_fkey"
  FOREIGN KEY ("run_session_id") REFERENCES "executor_run_sessions"("id")
  ON DELETE SET NULL ON UPDATE CASCADE NOT VALID;
ALTER TABLE "executor_commands" VALIDATE CONSTRAINT "executor_commands_run_session_id_fkey";
CREATE INDEX "executor_commands_run_session_id_idx" ON "executor_commands" ("run_session_id");

-- A closed session rings the computer's doorbell, so the daemon ends its
-- work at once rather than at its next poll.
CREATE FUNCTION nessie_executor_run_session_close_wake() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM nessie_executor_daemon_wake(NEW.executor_id, 'commands', false);
  RETURN NULL;
END $$;

CREATE TRIGGER executor_run_sessions_close_daemon_wake AFTER UPDATE OF "closed_at" ON "executor_run_sessions"
FOR EACH ROW WHEN (OLD."closed_at" IS NULL AND NEW."closed_at" IS NOT NULL)
EXECUTE FUNCTION nessie_executor_run_session_close_wake();

-- The first run of a run's continuation chain, and whether any run of a
-- chain is still live. The trigger below and the API (`executor-run-sessions.ts`)
-- share these, so a chain ends by one definition.
CREATE FUNCTION nessie_executor_run_chain_root(run uuid) RETURNS uuid LANGUAGE sql STABLE AS $$
  WITH RECURSIVE up(id, parent, depth) AS (
    SELECT r.id, r.continuation_of_run_id, 0 FROM runs r WHERE r.id = run
    UNION ALL
    SELECT r.id, r.continuation_of_run_id, up.depth + 1 FROM runs r JOIN up ON r.id = up.parent
    WHERE up.depth < 256
  )
  SELECT id FROM up ORDER BY depth DESC LIMIT 1
$$;

CREATE FUNCTION nessie_executor_run_chain_live(root uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
  WITH RECURSIVE down(id, depth) AS (
    SELECT root, 0
    UNION ALL
    SELECT r.id, down.depth + 1 FROM runs r JOIN down ON r.continuation_of_run_id = down.id
    WHERE down.depth < 256
  )
  SELECT EXISTS (
    SELECT 1 FROM down JOIN runs r ON r.id = down.id WHERE r.status NOT IN ('completed', 'failed', 'cancelled')
  )
$$;

-- A run chain that has ended closes its sessions (`run_ended`), whichever
-- path ended it. Deferred to commit: a resume ends the parked run and starts
-- its continuation in one transaction, and only a chain with no live run left
-- has ended. A session opened after its chain ended (a person approving a
-- reviewed workspace promotion) closes when its last command answers.
CREATE FUNCTION nessie_executor_run_session_run_ended() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  chain_root uuid := nessie_executor_run_chain_root(NEW.id);
BEGIN
  IF chain_root IS NULL OR nessie_executor_run_chain_live(chain_root) THEN
    RETURN NULL;
  END IF;
  UPDATE executor_run_sessions s SET closed_at = CURRENT_TIMESTAMP, close_reason = 'run_ended'
  WHERE s.run_id = chain_root AND s.closed_at IS NULL;
  RETURN NULL;
END $$;

CREATE CONSTRAINT TRIGGER runs_executor_run_session_run_ended AFTER UPDATE OF "status" ON "runs"
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW WHEN (NEW."status" IN ('completed', 'failed', 'cancelled') AND OLD."status" IS DISTINCT FROM NEW."status")
EXECUTE FUNCTION nessie_executor_run_session_run_ended();
