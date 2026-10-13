ALTER TABLE email_message_processing ADD COLUMN index_cursor integer NOT NULL DEFAULT 0;
CREATE TABLE email_message_chunks (
 message_id uuid NOT NULL REFERENCES email_message_processing(message_id) ON DELETE CASCADE,
 chunk_index integer NOT NULL, version integer NOT NULL, source_hash text NOT NULL,
 content text NOT NULL, embedding vector(1024) NOT NULL, embedding_model text NOT NULL,
 PRIMARY KEY (message_id, chunk_index)
);
