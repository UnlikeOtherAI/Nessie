CREATE TABLE comms_website_chat_starts (
 visitor_row_id UUID NOT NULL REFERENCES comms_website_chat_visitors(id) ON DELETE CASCADE,
 client_start_id TEXT NOT NULL, input_digest TEXT NOT NULL,
 conversation_id UUID NOT NULL,
 message_id UUID NOT NULL,
 PRIMARY KEY (visitor_row_id, client_start_id)
);
