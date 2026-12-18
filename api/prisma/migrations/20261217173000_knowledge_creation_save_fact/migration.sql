CREATE OR REPLACE FUNCTION public.nessie_capture_knowledge_save_revision() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.kind IN ('page_created', 'version_created') AND NEW.version_id IS NOT NULL THEN
    NEW.created_at := clock_timestamp();
    SELECT version_number, draft_revision INTO NEW.version_number, NEW.draft_revision
      FROM public.knowledge_page_versions WHERE id = NEW.version_id AND page_id = NEW.page_id;
  END IF;
  RETURN NEW;
END $$;
