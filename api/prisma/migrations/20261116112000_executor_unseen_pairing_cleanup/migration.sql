-- A pairing attempt that was cancelled, expired or superseded before any daemon
-- was heard from never became a computer. New attempts are removed when they
-- end; this hides the ones that ended before that rule, so the Computers list
-- stops showing them as disconnected twins of real computers. The rows stay:
-- only `removed_at` is set, which every people-facing read already honours.
UPDATE "executors"
SET "removed_at" = CURRENT_TIMESTAMP
WHERE "status" = 'revoked'
  AND "last_seen_at" IS NULL
  AND "removed_at" IS NULL;
