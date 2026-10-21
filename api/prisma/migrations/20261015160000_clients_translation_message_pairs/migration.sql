-- Keep the operator's original words beside the reviewed translation that was
-- sent to a client. Existing messages remain single-language.
ALTER TABLE "comms_messages"
ADD COLUMN "translation_source_body" TEXT,
ADD COLUMN "translation_source_language" TEXT,
ADD COLUMN "translation_target_language" TEXT;
