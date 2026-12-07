-- The autosave pin check probes every anchor for the version, including resolved notes.
CREATE INDEX CONCURRENTLY kb_annotations_anchor_version_idx
  ON knowledge_page_annotations (anchor_version_id);
