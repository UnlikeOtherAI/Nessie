-- Legacy running attempts lack positive evidence of a pre-inference hand-back.
ALTER TABLE "runs" ADD COLUMN "setup_retry_at" TIMESTAMP(3);
