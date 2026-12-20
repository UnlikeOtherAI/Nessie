ALTER TABLE "executors" ADD COLUMN "builderella_host" JSONB,
    ADD COLUMN "builderella_observed_at" TIMESTAMP(3);

CREATE TABLE "builderella_exchanges" (
    "id" UUID PRIMARY KEY,
    "executor_id" UUID NOT NULL REFERENCES "executors"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "epoch" BIGINT NOT NULL,
    "public_key" TEXT NOT NULL,
    "fleet_id" TEXT NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "request" JSONB NOT NULL,
    "delivered" BOOLEAN NOT NULL DEFAULT false,
    "response" TEXT
);
CREATE INDEX "builderella_exchanges_executor_id_expires_at_idx" ON "builderella_exchanges"("executor_id", "expires_at");
CREATE INDEX "builderella_exchanges_expires_at_idx" ON "builderella_exchanges"("expires_at");
