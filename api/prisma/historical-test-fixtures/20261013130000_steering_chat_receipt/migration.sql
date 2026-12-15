ALTER TABLE "run_steering_inputs"
  ADD COLUMN "sent_to_chat_at" TIMESTAMP(3),
  ADD COLUMN "sent_message_id" UUID;

-- Earlier sends already used the input id as their chat retry key. Recover
-- their receipt only for the same author in the run's own exchange.
UPDATE "run_steering_inputs" AS input
SET "sent_to_chat_at" = message."created_at", "sent_message_id" = message."id"
FROM "runs" AS run, "messages" AS message
WHERE input."run_id" = run."id"
  AND input."dropped_at" IS NOT NULL
  AND message."client_message_id" = input."id"::text
  AND message."user_id" = input."user_id"
  AND message."role" = 'user'
  AND message."thread_id" = run."thread_id"
  AND message."root_message_id" IS NOT DISTINCT FROM run."reply_root_message_id";

-- The receipt survives removal of the message, so the pointer has no FK.
ALTER TABLE "run_steering_inputs"
  ADD CONSTRAINT "run_steering_inputs_chat_receipt_check" CHECK (
    ("sent_to_chat_at" IS NULL AND "sent_message_id" IS NULL)
    OR ("sent_to_chat_at" IS NOT NULL AND "sent_message_id" IS NOT NULL AND "dropped_at" IS NOT NULL)
  );
