DROP TABLE "comms_crm_suggestion_preferences";
ALTER TABLE "comms_crm_message_suggestions" DROP COLUMN "created_automatically";
ALTER TABLE "comms_crm_message_reviews" ADD COLUMN "context_reviewed_at" TIMESTAMP(3);
ALTER TABLE "comms_crm_message_suggestions" ADD COLUMN "confirmation_message" TEXT;
