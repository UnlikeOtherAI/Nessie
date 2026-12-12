import type { AppListResponse, AppSummaryRecord, IntegrationSlug, NessieAppKind } from '@nessie/schemas'

/**
 * `?view=shelf`: the store's answer for Verified by Nessie's own group
 * (`GET /api/v1/integrations/apps?vouched=true`), drawn from Nessie's real manifest files so
 * the picture is the list people get. This fixture plays the server: it pages
 * by the store's page size and matches a search on names and the words people
 * type, as Postgres does for the real read.
 */

type ManifestFile = {
  catalogId: string
  slug: string
  kind: NessieAppKind
  definition?: { name: string; vendor: string; categories: AppSummaryRecord['primaryCategory'][];
    listing: { shortDescription: string; aliases: string[] }; auth: { method: string } }
  metadata?: { displayName: string; description: string; vendor: string | null;
    categories: AppSummaryRecord['primaryCategory'][] }
  remotes?: Array<{ auth: { method: AppSummaryRecord['authMethod'] } }>
  /** Absent on an API entry, whose copy is in its definition. */
  listing?: { displayName?: string; shortDescription?: string; vendor?: string; aliases: string[]
    primaryCategory?: AppSummaryRecord['primaryCategory']; secondaryCategories?: AppSummaryRecord['primaryCategory'][]
    integration?: IntegrationSlug }
}

const files = import.meta.glob<ManifestFile>('../../../packages/nessie-apps/apps/*.json',
  { eager: true, import: 'default' })

/** The store's flat page size (`CATEGORY_PAGE_LIMIT`). */
const PAGE = 48

const summaryOf = (file: ManifestFile): AppSummaryRecord => {
  const { definition, metadata } = file
  const listing: NonNullable<ManifestFile['listing']> = file.listing ?? { aliases: [] }
  const displayName = definition?.name ?? metadata?.displayName ?? listing.displayName ?? file.slug
  const categories = definition?.categories ?? metadata?.categories
    ?? [listing.primaryCategory ?? 'other', ...(listing.secondaryCategories ?? [])]
  const authMethod = (definition?.auth.method === 'path_token' ? 'bearer' : definition?.auth.method)
    ?? file.remotes?.[0]?.auth.method ?? 'oauth2'
  return {
    id: file.catalogId, slug: file.slug, name: file.slug, displayName,
    shortDescription: definition?.listing.shortDescription ?? metadata?.description ?? listing.shortDescription ?? '',
    vendor: definition?.vendor ?? metadata?.vendor ?? listing.vendor ?? null,
    iconUrl: null, primaryCategory: categories[0] ?? 'other', categories, tags: [],
    aliases: definition?.listing.aliases ?? listing.aliases,
    trustLevel: file.kind === 'connector' ? 'verified' : 'nessie', nessieApproved: false, madeByNessie: false,
    nessieApproval: null, distribution: file.kind === 'builtin' ? 'builtin' : 'remote',
    authMethod: authMethod as AppSummaryRecord['authMethod'], appSource: 'nessie', nessieApp: file.kind,
    featured: false, featuredOrder: null, toolCount: null, resourceCount: null, promptCount: null,
    managedByIntegration: false, locked: false, connectionCount: 0, state: 'available',
    ...(listing.integration ? { integrationPath: `/admin/apps/integrations/${listing.integration}` } : {}),
  }
}

export const NESSIE_APPS: readonly AppSummaryRecord[] = Object.values(files).map(summaryOf)
  .sort((left, right) => left.displayName.localeCompare(right.displayName) || left.id.localeCompare(right.id))

const matches = (app: AppSummaryRecord, query: string): boolean => {
  const words = query.trim().toLowerCase()
  return [app.displayName, app.vendor ?? '', ...app.aliases].some((value) => value.toLowerCase().includes(words))
}

/** The page `GET /api/v1/integrations/apps?…vouched=true` answers, or null for any other read. */
export const nessieAppsPage = (path: string): AppListResponse | null => {
  const url = new URL(path, 'https://fixture.invalid')
  if (url.pathname !== '/api/v1/integrations/apps' || url.searchParams.get('vouched') !== 'true') return null
  const query = url.searchParams.get('query') ?? ''
  const offset = Number(url.searchParams.get('offset') ?? 0)
  const matched = query ? NESSIE_APPS.filter((app) => matches(app, query)) : NESSIE_APPS
  const counts = new Map<AppSummaryRecord['primaryCategory'], number>()
  for (const app of matched) counts.set(app.primaryCategory, (counts.get(app.primaryCategory) ?? 0) + 1)
  return {
    apps: matched.slice(offset, offset + PAGE),
    categories: [...counts].map(([category, count]) => ({ category, label: category, count })),
    featured: [], installedCount: 0, totalCount: NESSIE_APPS.length,
  }
}

export type FixtureConnector = 'asana' | 'stripe' | 'odoo' | 'google-analytics' | 'freshdesk' | 'zendesk' | 'woocommerce' | 'quickbooks-online'
  | 'shopify-admin' | 'servicenow' | 'n8n' | 'mongodb-atlas' | 'twilio' | 'whatsapp-business' | 'google-ads'

// Representative tools from each provider's manifest.
export const newAppTools: Partial<Record<FixtureConnector, Array<{ name: string; description: string }>>> = {
  asana: [],
  'shopify-admin': [{ name: 'store_access', description: 'Check store permissions.' },
    { name: 'admin_query', description: 'Read store data.' },
    { name: 'admin_mutation', description: 'Change store data.' }],
  'stripe': [
    { name: 'customers_list', description: 'List Stripe customers.' },
    { name: 'refunds_create', description: 'Issue a sandbox refund.' },
  ],
  twilio: [
    { name: 'messages_list', description: 'List the SMS and MMS messages on the account.' },
    { name: 'message_send', description: 'Send an SMS from one of the account\'s numbers.' },
  ],
  'whatsapp-business': [
    { name: 'templates_list', description: 'List the WhatsApp Business account\'s message templates.' },
    { name: 'template_send', description: 'Send an approved message template to a WhatsApp number.' },
  ],
  'google-ads': [
    { name: 'customers_list', description: 'List the Google Ads accounts the signed-in user can reach.' },
    { name: 'search', description: 'Run a Google Ads Query Language query against one account.' },
  ],
}
