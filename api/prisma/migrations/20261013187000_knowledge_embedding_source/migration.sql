ALTER TABLE knowledge_page_versions ADD COLUMN embedding_source "MessageEmbeddingSource";
CREATE FUNCTION reject_knowledge_embedding_source_downgrade() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.embedding_source = 'omitted_private_source'
    AND NEW.embedding_source IS DISTINCT FROM OLD.embedding_source THEN
    RAISE EXCEPTION 'Private-source version embedding omission cannot be withdrawn' USING ERRCODE = '23514';
  END IF;
  IF OLD.embedding_source = 'deployment' AND NEW.embedding_source IS NULL THEN
    RAISE EXCEPTION 'Version embedding admission cannot be erased' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER knowledge_embedding_source_monotonic
BEFORE UPDATE OF embedding_source ON knowledge_page_versions
FOR EACH ROW EXECUTE FUNCTION reject_knowledge_embedding_source_downgrade();
