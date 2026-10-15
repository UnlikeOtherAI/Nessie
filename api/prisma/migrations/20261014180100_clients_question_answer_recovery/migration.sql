ALTER TABLE "comms_questions" ADD COLUMN "answer_recovery_run_id" UUID;
CREATE UNIQUE INDEX "comms_questions_answer_recovery_run_id_key" ON "comms_questions"("answer_recovery_run_id");
