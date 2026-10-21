ALTER TABLE "comms_crm_message_suggestions" ADD COLUMN "target_record_id" TEXT;
ALTER TABLE "comms_crm_message_suggestions" DROP CONSTRAINT "comms_crm_message_suggestions_status_check";
ALTER TABLE "comms_crm_message_suggestions" ADD CONSTRAINT "comms_crm_message_suggestions_status_check"
  CHECK ("status" IN ('open','created','cancelled','unknown'));
