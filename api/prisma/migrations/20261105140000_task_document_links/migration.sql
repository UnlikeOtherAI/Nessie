CREATE TABLE "task_document_links" (
  "task_id" UUID NOT NULL REFERENCES "tasks"("id") ON DELETE CASCADE,
  "page_id" UUID NOT NULL REFERENCES "knowledge_pages"("id") ON DELETE CASCADE,
  "created_by" UUID NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "task_document_links_pkey" PRIMARY KEY ("task_id", "page_id")
);
CREATE INDEX "task_document_links_page_id_idx" ON "task_document_links"("page_id");
