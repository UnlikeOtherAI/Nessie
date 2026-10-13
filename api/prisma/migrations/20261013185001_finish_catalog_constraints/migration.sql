DROP TABLE catalog_category_backfill;
ALTER TABLE agent_skill_policies ADD CONSTRAINT agent_skill_policy_mode
  CHECK (mode IN ('all_published', 'selected_only'));
ALTER TABLE agent_skill_selections ADD CONSTRAINT agent_skill_selection_mode
  CHECK (load_mode IN ('available', 'always', 'excluded'));
ALTER TABLE platform_skills ADD CONSTRAINT platform_skill_origin
  CHECK (origin IN ('nessie', 'community'));
ALTER TABLE platform_skills ADD CONSTRAINT platform_skill_default_mode
  CHECK (default_load_mode IS NULL OR default_load_mode IN ('available', 'always'));
ALTER TABLE catalog_content_reviews ADD CONSTRAINT catalog_content_review_subject
  CHECK (subject_kind IN ('skill_bundle', 'mcp_app'));
ALTER TABLE catalog_content_reviews ADD CONSTRAINT catalog_content_review_state
  CHECK (state IN ('pending', 'checking', 'clean', 'blocked', 'uncertain', 'unavailable', 'oversized'));
ALTER TABLE mcp_app_curation_revisions ADD CONSTRAINT mcp_app_curation_classification
  CHECK (classification IN ('nessie_made', 'nessie_approved', 'checked', 'public_unverified'));
