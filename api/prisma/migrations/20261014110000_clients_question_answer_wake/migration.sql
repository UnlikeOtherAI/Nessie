-- Only the fresh server-created wake for an intentional answer can use its reply authority.
ALTER TABLE "comms_questions" ADD COLUMN "answer_kickoff_message_id" UUID;
CREATE UNIQUE INDEX "comms_questions_answer_kickoff_message_id_key"
  ON "comms_questions"("answer_kickoff_message_id");
