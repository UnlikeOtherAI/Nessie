CREATE TABLE platform_skill_category_aliases (
  name TEXT PRIMARY KEY,
  category_id UUID NOT NULL REFERENCES platform_skill_categories(id) ON DELETE CASCADE
);
CREATE INDEX platform_skill_category_aliases_category_id_idx ON platform_skill_category_aliases(category_id);
INSERT INTO platform_skill_category_aliases(name, category_id)
SELECT name, id FROM platform_skill_categories;
