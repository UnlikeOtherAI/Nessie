-- A worker may reassess an unresolved legacy question after its private notice expires.
ALTER TABLE "dev_ticket_coordination" ADD COLUMN "question_policy" INTEGER;
