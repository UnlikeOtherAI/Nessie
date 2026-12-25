-- What a tool call is writing into a page, ahead of its save. Working data:
-- one row for as long as the call runs, read by whoever opens the page
-- mid-way (docs/standards/live-document-streaming.md, "The page's live draft").
CREATE TABLE "knowledge_page_live_drafts" (
    "id" UUID NOT NULL,
    "page_id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "run_id" UUID NOT NULL,
    "mode" TEXT NOT NULL,
    "seq" INTEGER NOT NULL DEFAULT 0,
    "files" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "knowledge_page_live_drafts_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "knowledge_page_live_drafts_page_id_updated_at_idx"
  ON "knowledge_page_live_drafts"("page_id", "updated_at");
CREATE INDEX "knowledge_page_live_drafts_run_id_idx" ON "knowledge_page_live_drafts"("run_id");
CREATE INDEX "knowledge_page_live_drafts_updated_at_idx" ON "knowledge_page_live_drafts"("updated_at");

ALTER TABLE "knowledge_page_live_drafts" ADD CONSTRAINT "knowledge_page_live_drafts_page_id_fkey"
  FOREIGN KEY ("page_id") REFERENCES "knowledge_pages"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "knowledge_page_live_drafts" ADD CONSTRAINT "knowledge_page_live_drafts_run_id_fkey"
  FOREIGN KEY ("run_id") REFERENCES "runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;
