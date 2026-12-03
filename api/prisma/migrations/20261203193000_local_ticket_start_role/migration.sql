CREATE TYPE "TicketCodingSessionRole" AS ENUM ('implementer', 'reviewer');
ALTER TABLE "executor_commands" ADD COLUMN "ticket_start_role" "TicketCodingSessionRole";
