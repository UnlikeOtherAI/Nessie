ALTER TABLE public.knowledge_change_journal ADD COLUMN document_content_hash text;

CREATE OR REPLACE FUNCTION public.nessie_capture_knowledge_save_revision() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.kind IN ('page_created', 'version_created') AND NEW.version_id IS NOT NULL THEN
    SELECT GREATEST(clock_timestamp() AT TIME ZONE 'UTC', v.created_at), v.version_number, v.draft_revision,
      CASE WHEN p.kind = 'file' THEN COALESCE(v.source_content_hash, a.stored_sha256) END
      INTO NEW.created_at, NEW.version_number, NEW.draft_revision, NEW.file_content_hash
      FROM public.knowledge_page_versions v
      JOIN public.knowledge_pages p ON p.id = v.page_id
      LEFT JOIN public.attachments a ON a.id = v.attachment_id AND a.organization_id = NEW.organization_id
      WHERE v.id = NEW.version_id AND v.page_id = NEW.page_id;
  END IF;
  RETURN NEW;
END $$;
