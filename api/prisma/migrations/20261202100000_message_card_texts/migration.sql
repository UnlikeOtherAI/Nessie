CREATE TABLE "message_card_texts" (
    "key" TEXT NOT NULL,
    "message_id" UUID NOT NULL,
    "lease_token" UUID,
    "text" TEXT,
    "expires_at" TIMESTAMPTZ NOT NULL,
    CONSTRAINT "message_card_texts_pkey" PRIMARY KEY ("key"),
    CONSTRAINT "message_card_texts_message_id_fkey"
      FOREIGN KEY ("message_id") REFERENCES "messages"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "message_card_texts_expires_at_idx" ON "message_card_texts"("expires_at");
CREATE INDEX "message_card_texts_message_id_idx" ON "message_card_texts"("message_id");
