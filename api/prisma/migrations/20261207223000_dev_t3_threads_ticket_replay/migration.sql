CREATE UNIQUE INDEX "dev_thread_links_ticket_request_key"
  ON "dev_thread_links" ("environment_id", "task_id", "request_key");
