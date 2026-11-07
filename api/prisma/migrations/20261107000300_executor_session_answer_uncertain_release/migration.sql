-- An answer whose delivery is uncertain (`outcome_unknown`) no longer holds
-- its request. `20261107000000_executor_live_sessions` kept it open, but its
-- payload is erased on that receipt, so nothing could ever deliver it again
-- and every new answer was refused for the day the row is kept while the
-- request still waited on the computer. A double answer is the executor's to
-- prevent: it claims each request once and answers it once.
--
-- `executor_session_actions` holds at most a day of short-lived actions, so
-- the index is rebuilt in place, inside Prisma's migration transaction: no
-- insert sees the table without one. The previous release reads the index only
-- as a refusal on insert, and the narrower one refuses a subset of what it did.
DROP INDEX IF EXISTS "executor_session_actions_open_answer_key";

CREATE UNIQUE INDEX "executor_session_actions_open_answer_key"
  ON "executor_session_actions" ("executor_id", "session_id", "request_id")
  WHERE "request_id" IS NOT NULL AND "state" IN ('pending', 'accepted');
