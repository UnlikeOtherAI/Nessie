ALTER TABLE catalog_content_reviews ADD COLUMN attempts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE runs ADD COLUMN skill_policy_snapshot JSONB;
