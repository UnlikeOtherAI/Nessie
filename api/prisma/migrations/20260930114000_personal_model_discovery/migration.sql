ALTER TABLE "runs" ADD COLUMN "model_context_window_tokens" INTEGER;

CREATE TABLE "model_subscription_model_restrictions" (
  "subscription_id" UUID NOT NULL,
  "epoch" INTEGER NOT NULL,
  "model" VARCHAR(200) NOT NULL,
  "reason" VARCHAR(500) NOT NULL,
  "context_window_tokens" INTEGER,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "model_subscription_model_restrictions_pkey" PRIMARY KEY ("subscription_id", "epoch", "model"),
  CONSTRAINT "model_subscription_model_restrictions_subscription_id_fkey"
    FOREIGN KEY ("subscription_id") REFERENCES "model_subscriptions"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
