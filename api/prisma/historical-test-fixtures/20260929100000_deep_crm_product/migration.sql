-- DeepCRM as a first-party managed product (docs/plans/2026-09-28-deepcrm-agent-tools):
-- the `deep-crm` IntegratedProduct row, named exactly like the public catalog
-- entry so `isManagedIntegrationCatalogRecord` recognises the pair.
--
-- The catalog entry itself is seeded by `seedPublicConnectors` (its endpoint
-- comes from the deployment's NESSIE_DEEPCRM_MCP_URL), which also back-links
-- it on a fresh database. Where it already exists, this migration links it.
-- No product account link is needed: the DeepCRM caller never reads one, so
-- the login bootstrap creating one for this `uoa_sso` product is harmless.
-- Its category, `crm_sales`, is added by 20260929095000 in a migration of its
-- own: Postgres cannot use an enum value added in the same transaction.
-- Idempotent, like the sibling product seeds.

INSERT INTO "integrated_products" (
  "id",
  "slug",
  "name",
  "summary",
  "category",
  "launch_url",
  "api_base_url",
  "auth_mode",
  "default_install_state",
  "plugin_manifest_ref",
  "health_status",
  "capabilities",
  "setup_hint",
  "sort_order",
  "created_at",
  "updated_at"
) VALUES (
  '8f3a5a00-0e64-4d10-a517-0d0b69c1d105',
  'deep-crm',
  'DeepCRM',
  'The team''s customer records, used by its agents as the person they act for.',
  'crm_sales',
  NULL,
  'https://api.deepcrm.live',
  'uoa_sso',
  'native',
  'first-party/deep-crm',
  'unknown',
  ARRAY['customer_records', 'agent_tools']::TEXT[],
  'Choose DeepCRM as the team''s CRM in Clients › CRM settings; agents then use it as the person they act for.',
  25,
  CURRENT_TIMESTAMP,
  CURRENT_TIMESTAMP
)
ON CONFLICT ("slug") DO UPDATE SET
  "name" = EXCLUDED."name",
  "summary" = EXCLUDED."summary",
  "category" = EXCLUDED."category",
  "launch_url" = EXCLUDED."launch_url",
  "api_base_url" = EXCLUDED."api_base_url",
  "auth_mode" = EXCLUDED."auth_mode",
  "default_install_state" = EXCLUDED."default_install_state",
  "plugin_manifest_ref" = EXCLUDED."plugin_manifest_ref",
  "capabilities" = EXCLUDED."capabilities",
  "setup_hint" = EXCLUDED."setup_hint",
  "sort_order" = EXCLUDED."sort_order",
  "updated_at" = CURRENT_TIMESTAMP;

UPDATE "integrated_products" "product"
SET
  "mcp_catalog_entry_id" = "catalog"."id",
  "updated_at" = CURRENT_TIMESTAMP
FROM "mcp_catalog_entries" "catalog"
WHERE "product"."slug" = 'deep-crm'
  AND "catalog"."id" = 'b0c7e6d2-7e2a-4f1a-9c3e-000000000003'::UUID
  AND "catalog"."name" = 'deep-crm'
  AND "catalog"."organization_id" IS NULL
  AND "catalog"."visibility" = 'public'
  AND "product"."mcp_catalog_entry_id" IS DISTINCT FROM "catalog"."id";
