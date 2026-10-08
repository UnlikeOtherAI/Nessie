ALTER TABLE "runs" ADD COLUMN "ticket_work_id" UUID;
ALTER TABLE "runs" ADD CONSTRAINT "runs_ticket_work_id_fkey"
  FOREIGN KEY ("ticket_work_id") REFERENCES "agent_ticket_work"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "runs_ticket_work_id_idx" ON "runs"("ticket_work_id");
