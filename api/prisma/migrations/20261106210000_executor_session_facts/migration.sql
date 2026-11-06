ALTER TABLE "executor_host_sessions" ADD COLUMN "turn" INTEGER, ADD COLUMN "total_cost_usd" DOUBLE PRECISION, ADD COLUMN "last_turn_ended_at" TIMESTAMP(3);
