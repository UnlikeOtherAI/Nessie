ALTER TABLE agent_skill_policies ADD COLUMN unavailable_selections JSONB NOT NULL DEFAULT '[]';
INSERT INTO platform_skill_categories (id, slug, name, position, updated_at)
SELECT md5('nessie:skill-category:' || name)::uuid, 'category-' || md5(name), name, position, CURRENT_TIMESTAMP
FROM (VALUES
  ('Everyday work and planning', 10), ('Brand and audience', 20),
  ('SEO, websites and content', 30), ('Social media and video', 40),
  ('Email marketing', 50), ('Campaigns, advertising and partnerships', 60),
  ('Reporting and launches', 70), ('Engineering', 80)
) AS defaults(name, position) ON CONFLICT (name) DO NOTHING;
