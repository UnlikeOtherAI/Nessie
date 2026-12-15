CREATE TABLE "dev_build_samples" (
  "stream" CHAR(64) NOT NULL,
  "bucket" BIGINT NOT NULL,
  "at" BIGINT NOT NULL,
  "cpu_ms" BIGINT NOT NULL,
  "memory" BIGINT NOT NULL,
  CONSTRAINT "dev_build_samples_pkey" PRIMARY KEY ("stream", "bucket")
);
CREATE INDEX "dev_build_samples_at_idx" ON "dev_build_samples" ("at");
