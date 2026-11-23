CREATE TABLE "message_reference_lists" (
    "message_id" UUID PRIMARY KEY REFERENCES "messages"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "sources" JSONB NOT NULL
);
