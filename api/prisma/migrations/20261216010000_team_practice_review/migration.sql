-- A private review belongs to its source run. Only publication creates a shared thought.
CREATE TABLE "team_practice_reviews" (
  "id" UUID PRIMARY KEY,
  "run_id" UUID NOT NULL REFERENCES "runs"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "team_id" UUID NOT NULL,
  "agent_id" UUID NOT NULL,
  "requester_id" UUID NOT NULL,
  "slot" TEXT NOT NULL,
  "attempt" INTEGER NOT NULL CHECK ("attempt" IN (0, 1)),
  "kind" TEXT NOT NULL CHECK ("kind" IN ('procedure', 'template', 'example')),
  "draft" JSONB NOT NULL,
  "evidence" JSONB NOT NULL,
  "version" TEXT NOT NULL,
  "decision" TEXT NOT NULL DEFAULT 'pending'
    CHECK ("decision" IN ('pending','checking','revise','private','share')),
  "reason" TEXT,
  "thought_id" UUID,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "team_practice_publication" CHECK (("decision" = 'share') = ("thought_id" IS NOT NULL)),
  CONSTRAINT "team_practice_revision" CHECK ("decision" <> 'revise' OR "attempt" = 0)
);
CREATE UNIQUE INDEX "team_practice_source_attempt" ON "team_practice_reviews" ("run_id", "slot", "attempt");
CREATE UNIQUE INDEX "team_practice_team_version" ON "team_practice_reviews" ("team_id", "version");
CREATE UNIQUE INDEX "team_practice_reviews_thought_id_key" ON "team_practice_reviews" ("thought_id");
