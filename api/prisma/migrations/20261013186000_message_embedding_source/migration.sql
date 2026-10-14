CREATE TYPE "MessageEmbeddingSource" AS ENUM ('deployment', 'omitted_private_source');
ALTER TABLE "messages" ADD COLUMN "embedding_source" "MessageEmbeddingSource";

-- NULL historical rows require a metadata-only source admission before reads.
-- Privacy omission is terminal even if an agent or channel choice later changes.
CREATE FUNCTION reject_message_embedding_source_downgrade() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.embedding_source = 'omitted_private_source'
    AND NEW.embedding_source IS DISTINCT FROM OLD.embedding_source THEN
    RAISE EXCEPTION 'Private-source embedding omission cannot be withdrawn'
      USING ERRCODE = '23514';
  END IF;
  IF OLD.embedding_source = 'deployment' AND NEW.embedding_source IS NULL THEN
    RAISE EXCEPTION 'Embedding source admission cannot be erased'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER message_embedding_source_monotonic
BEFORE UPDATE OF embedding_source ON messages
FOR EACH ROW EXECUTE FUNCTION reject_message_embedding_source_downgrade();
