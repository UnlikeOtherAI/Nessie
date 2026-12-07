import { z } from 'zod';
/**
 * The Integrations pages (`/admin/apps/integrations/:slug`): each one knows
 * every way its service connects. Kept apart from the accounts read model so
 * the MCP transport contract can name a page without importing that model.
 */
export declare const INTEGRATION_SLUGS: readonly ["google-workspace", "google-analytics", "odoo", "microsoft-365", "slack", "jira", "linear", "github", "trello", "deep-water", "cloud-browser", "local-ai", "memory"];
export declare const IntegrationSlugSchema: z.ZodEnum<["google-workspace", "google-analytics", "odoo", "microsoft-365", "slack", "jira", "linear", "github", "trello", "deep-water", "cloud-browser", "local-ai", "memory"]>;
export type IntegrationSlug = z.infer<typeof IntegrationSlugSchema>;
/**
 * The Nessie-relative address of an integration's page. Odoo and Google
 * Analytics are catalogue apps, so their page is their app page; every other
 * integration has a page of its own.
 */
export declare const integrationPath: (slug: IntegrationSlug) => string;
/** An integration page's address on the wire: Nessie-relative, never a host. */
export declare const IntegrationPathSchema: z.ZodString;
