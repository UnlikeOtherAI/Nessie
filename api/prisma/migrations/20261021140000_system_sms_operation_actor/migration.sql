-- A call proof SMS is triggered by a signed inbound call, not by a signed-in person.
ALTER TABLE "sms_operations" ALTER COLUMN "actor_user_id" DROP NOT NULL;
