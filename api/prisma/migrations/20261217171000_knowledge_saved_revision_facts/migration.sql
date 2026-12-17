ALTER TABLE public.knowledge_change_journal
  ADD COLUMN version_number integer,
  ADD COLUMN draft_revision integer;

CREATE FUNCTION public.nessie_capture_knowledge_save_revision() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.kind = 'version_created' THEN
    NEW.created_at := clock_timestamp();
    SELECT version_number, draft_revision INTO NEW.version_number, NEW.draft_revision
      FROM public.knowledge_page_versions WHERE id = NEW.version_id AND page_id = NEW.page_id;
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER knowledge_change_journal_save_revision
  BEFORE INSERT ON public.knowledge_change_journal
  FOR EACH ROW EXECUTE FUNCTION public.nessie_capture_knowledge_save_revision();
