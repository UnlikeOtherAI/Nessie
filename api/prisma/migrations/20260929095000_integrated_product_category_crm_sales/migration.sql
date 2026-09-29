-- A CRM is a product category of its own, with the App Store's id for the same
-- shelf ("CRM & Sales", `McpAppCategory.crm_sales`). DeepCRM's product row
-- (20260929100000) uses it; that insert runs in a later migration because
-- Postgres cannot use an enum value added in the same transaction.
ALTER TYPE "IntegratedProductCategory" ADD VALUE IF NOT EXISTS 'crm_sales';
