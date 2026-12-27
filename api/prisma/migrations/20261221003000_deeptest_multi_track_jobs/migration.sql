-- Multi-track DeepTest2 review jobs (security, decepticon, architecture)
ALTER TABLE "security_projects"
  ADD COLUMN IF NOT EXISTS "latest_job_id" VARCHAR(64),
  ADD COLUMN IF NOT EXISTS "default_tracks" TEXT[] NOT NULL DEFAULT ARRAY['security']::TEXT[],
  ADD COLUMN IF NOT EXISTS "decepticon_target" VARCHAR(2048),
  ADD COLUMN IF NOT EXISTS "decepticon_workspace" VARCHAR(1024);

ALTER TABLE "security_project_reviews"
  ADD COLUMN IF NOT EXISTS "job_id" VARCHAR(64),
  ADD COLUMN IF NOT EXISTS "tracks" TEXT[] NOT NULL DEFAULT ARRAY['security']::TEXT[],
  ADD COLUMN IF NOT EXISTS "track_investigations" JSONB;

CREATE INDEX IF NOT EXISTS "security_project_reviews_job_id_idx"
  ON "security_project_reviews" ("job_id")
  WHERE "job_id" IS NOT NULL;
