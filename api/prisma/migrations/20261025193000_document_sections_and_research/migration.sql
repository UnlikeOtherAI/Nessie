CREATE TABLE document_extractions (
  id UUID PRIMARY KEY, organization_id UUID NOT NULL,
  attachment_id UUID NOT NULL REFERENCES attachments(id) ON DELETE CASCADE ON UPDATE CASCADE,
  source_key TEXT NOT NULL, revision TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'queued', error TEXT, claim_token TEXT,
  total_pages INTEGER, processed_pages INTEGER NOT NULL DEFAULT 0, total_sections INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMP(3) NOT NULL DEFAULT now(), updated_at TIMESTAMP(3) NOT NULL DEFAULT now(),
  CHECK (status IN ('queued','processing','ready','failed')),
  CHECK (processed_pages >= 0 AND total_sections >= 0)
);
CREATE UNIQUE INDEX document_extractions_attachment_id_source_key_revision_key
  ON document_extractions(attachment_id,source_key,revision);
CREATE INDEX document_extractions_organization_id_attachment_id_idx ON document_extractions(organization_id,attachment_id);
CREATE TABLE document_sections (
  extraction_id UUID NOT NULL REFERENCES document_extractions(id) ON DELETE CASCADE ON UPDATE CASCADE,
  section_index INTEGER NOT NULL, page_number INTEGER, start_offset INTEGER NOT NULL, end_offset INTEGER NOT NULL,
  content TEXT NOT NULL, content_hash TEXT NOT NULL,
  PRIMARY KEY(extraction_id,section_index), CHECK(section_index >= 0 AND end_offset >= start_offset)
);
CREATE TABLE document_research (
  id UUID PRIMARY KEY, extraction_id UUID NOT NULL REFERENCES document_extractions(id) ON DELETE CASCADE ON UPDATE CASCADE,
  organization_id UUID NOT NULL, thread_id UUID NOT NULL, owner_agent_id UUID NOT NULL,
  principal_user_id UUID, question TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'reading', next_section INTEGER NOT NULL DEFAULT 0,
  reduce_level INTEGER NOT NULL DEFAULT 1, reduce_index INTEGER NOT NULL DEFAULT 0,
  claim_token TEXT, claim_expires_at TIMESTAMP(3), summary TEXT,
  created_at TIMESTAMP(3) NOT NULL DEFAULT now(), updated_at TIMESTAMP(3) NOT NULL DEFAULT now(),
  CHECK(status IN ('reading','reducing','complete'))
);
CREATE INDEX document_research_organization_id_thread_id_idx ON document_research(organization_id,thread_id);
CREATE TABLE document_research_notes (
  research_id UUID NOT NULL REFERENCES document_research(id) ON DELETE CASCADE ON UPDATE CASCADE,
  level INTEGER NOT NULL, note_index INTEGER NOT NULL, first_section INTEGER NOT NULL, last_section INTEGER NOT NULL,
  content TEXT NOT NULL, model TEXT NOT NULL, provider TEXT, run_id UUID NOT NULL,
  PRIMARY KEY(research_id,level,note_index), CHECK(level >= 0 AND note_index >= 0 AND last_section >= first_section)
);
