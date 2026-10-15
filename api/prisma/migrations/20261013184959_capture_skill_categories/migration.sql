-- Preserve the old labels across the category replacement, including unusual names.
CREATE TABLE catalog_category_backfill AS
SELECT id AS skill_id, category AS name FROM platform_skills;
